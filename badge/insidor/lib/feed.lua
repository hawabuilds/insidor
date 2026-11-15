-- INSIDOR'S FEED MODE ON THE BREAKPOINT BADGE (required by main.lua, which shows the first screen and
-- opens this with SELECT): For You's Most viewed posts, one card at a time, as the phone draws them;
-- a coin's chart as the token page draws it; and Buy as a QR the phone opens.
--
-- Everything comes from the read service's badge routes (services/read/src/badge*.ts), which cut the
-- phone's own replies to what a badge can take, so the order, the coin row and the chart are the
-- phone's, never worked out here.
--
-- ★ ONE OPEN CONNECTION, A CARD AT ONCE (the owner, 2026-11-15: "i want pfp and image to load
-- instantly"). While the feed is on screen the badge holds one socket to the read service
-- (badge-live.ts) and asks over it for everything a card needs at once, and for the next cards ahead:
-- the page of posts, the poster's picture, the coin's logo, the post's picture at the screen's full
-- resolution, a chart, a video. A card is drawn once its pieces are in (or after HOLD_MS), so it
-- appears whole, never piece by piece and never a blurred picture first. While that socket is
-- connecting or open a badge's web requests cannot go; when it cannot be opened (an old badge, or
-- it keeps failing) the feed falls back to the web routes, one request at a time, smaller pictures.
--
-- ★ NOTHING IS BOUGHT OR SIGNED ON THE BADGE. A badge is not a wallet (the badge docs: no key, ever).
-- Buy shows a QR to the coin's token page in the Insidor phone app, and the person buys there.
--
-- ★ AN ABSENCE IS A DASH WITH A REASON. A cap not read shows "-", a chart not read says so, a post
-- in a script the font lacks says that, a poster with no stored picture shows their letter.
--
-- ★ A MODE, NOT AN APP. main.lua owns the keys and the screen until it calls M.open; from then until
-- CANCEL on the feed hands back (the `leave` it passed), this module draws everything. While closed
-- (`screen` is "off") nothing it is still waiting on may draw over the first screen.

local M = {}
local leave = function() end

local API = "https://insidor.app/api/read"
local LIVE = "wss://read-production-a6c0.up.railway.app/badge/live"
local PHONE = "https://insidor.app/"
local PER_MINUTE = 50
local CHART_EVERY_MS = 15000
local CARD_PLAY_MS = 500    -- a video card left on screen this long plays its video in the card
local HOLD_MS = 700          -- the longest a card waits for its pieces before it is drawn anyway
local AHEAD = 3              -- cards whose pieces are asked for ahead of the one on screen
local NATIVE_KEPT = 14       -- full-resolution pictures kept (~36 KB a card's, ~70 KB a full screen's)
local LIVE_TRIES = 3         -- failed opens in a row before the feed falls back to the web

-- The phone app's colours (mobile, :root).
local BG, CARD, LINE, TAG = 0x0a0a0c, 0x131317, 0x1f1f26, 0x232329
local T1, T2, T3 = 0xf4f4f6, 0xa1a1aa, 0x7a7a85
local BRAND, UP, DOWN = 0x9945ff, 0x4ade80, 0xef454a

local screen = "off"         -- off | feed | chart | qr | full
local on_asset               -- set below: a piece landed; draws whatever was waiting for it

local function enc(s)
  return (s:gsub("[^%w%-%._~]", function(c) return string.format("%%%02X", c:byte()) end))
end

-------------------------------------------------------------------- the live connection

local link, link_up, link_fails, live_dead = nil, false, 0, false
local outbox = {}            -- asks waiting to go out (the badge holds at most 8 unsent)
local pending = {}           -- key -> the ask, until answered: sent again if the link reopens
local handle_live            -- set below: what an answer does

local function live_on()
  return link ~= nil
end

local function flush()
  while link_up and #outbox > 0 do
    local ok = link:send(outbox[1])
    if not ok then
      timer.after(60, flush)
      return
    end
    table.remove(outbox, 1)
  end
end

local function live_ask(key, msg)
  pending[key] = msg
  outbox[#outbox + 1] = msg
  flush()
end

local open_link
open_link = function()
  if link or live_dead or not ws or screen == "off" then return end
  link_up = false
  local mine
  mine = ws.open(LIVE, function(event, data)
    if link ~= mine then return end
    if event == "open" then
      link_up, link_fails = true, 0
      outbox = {}
      for _, msg in pairs(pending) do outbox[#outbox + 1] = msg end
      flush()
    elseif event == "message" then
      handle_live(data)
    elseif event == "close" then
      link, link_up = nil, false
      link_fails = link_fails + 1
      if link_fails >= LIVE_TRIES then
        -- The web routes take over: everything asked is asked again there.
        live_dead, pending, outbox = true, {}, {}
        if on_asset then on_asset("relink") end
      elseif screen ~= "off" then
        timer.after(1500, open_link)
      end
    end
  end)
  link = mine
end

local function close_link()
  if link then
    local l = link
    link, link_up = nil, false
    l:close()
  end
  outbox, pending = {}, {}
end

-------------------------------------------------------------------- the web (the fallback)

local queue, busy, sent, waiting = {}, false, {}, false

local function pump()
  if busy or waiting or live_on() or #queue == 0 then return end
  local now = sys.millis()
  while #sent > 0 and now - sent[1] > 60000 do table.remove(sent, 1) end
  if #sent >= PER_MINUTE then
    waiting = true
    timer.after(60000 - (now - sent[1]) + 50, function() waiting = false; pump() end)
    return
  end
  local job = table.remove(queue, 1)
  busy = true
  sent[#sent + 1] = now
  http.get(API .. job.path, function(ok, res)
    busy = false
    local body = nil
    if ok and res.status == 200 and not res.truncated then body = json.decode(res.body) end
    job.cb(body, ok and res.status or res)
    pump()
  end)
end

-- GET a badge route; cb(decoded or nil, status or error). `first` jumps the queue (what is on screen).
local function fetch(path, cb, first)
  if first then table.insert(queue, 1, { path = path, cb = cb }) else queue[#queue + 1] = { path = path, cb = cb } end
  pump()
end

-------------------------------------------------------------------- pieces: pictures

local pics, asked = {}, {}   -- "kind/id" -> {rows, pal} | false; asked while on its way

local function took_pic(key, d)
  asked[key] = nil
  if type(d) == "table" and d.rows and d.pal then
    local pal = {}
    for ch, rgb in pairs(d.pal) do pal[ch] = rgb end
    pics[key] = { rows = d.rows, pal = pal }
  else
    pics[key] = false
  end
  on_asset(key)
end

-- A picture (`kind` face | coin | post) at its small size: the kept one, or nil while it is asked for.
local function pic(kind, id)
  if id == nil then return nil end
  local key = kind .. "/" .. id
  if pics[key] ~= nil or asked[key] then return pics[key] end
  asked[key] = true
  if live_on() then live_ask("pic/" .. key, { t = "pic", k = kind, i = id })
  else fetch("/badge/pic/" .. key, function(d) took_pic(key, d) end, kind ~= "post") end
  return nil
end

local function draw_pic(x, y, p, scale)
  if not (p and ui.image) then return nil end
  return ui.image(x, y, p.rows, { palette = p.pal, scale = scale })
end

-- Full resolution (badge-still.ts): one picture pixel to one screen pixel, ~90 colours, in strips the
-- badge's own picture drawing reads. "card" (300 x 120) or "full" (320 x 216). Over the live link only.
local native, native_order, building, native_failed = {}, {}, {}, {}

local function keep_native(key, got)
  if not native[key] then native_order[#native_order + 1] = key end
  native[key] = got
  if #native_order > NATIVE_KEPT then native[table.remove(native_order, 1)] = nil end
end

local function want_native(file, size)
  local key = size .. "/" .. file
  if native[key] or native_failed[key] or building[key] or asked[key] then return end
  if not live_on() then return end
  asked[key] = true
  live_ask("still/" .. key, { t = "still", i = file, s = size })
end

local function draw_native(x, y, got)
  if not ui.image then return end
  for _, st in ipairs(got.strips) do ui.image(x, y + st.y, st.rows, { palette = got.chars, scale = 1 }) end
end

-- Sharp strips over the web (badge.ts, 2x), for a badge with no live link: cb(strips) or cb(nil).
local sharp_kept = {}
local function sharp_pic(size, file, cb)
  local key = size .. "/" .. file
  if sharp_kept[key] then return cb(sharp_kept[key]) end
  local got, pal, n, failed = {}, nil, nil, false
  local function ask(part)
    fetch("/badge/pic/post/" .. file .. "?size=" .. size .. "&part=" .. part, function(r)
      if failed then return end
      if not (type(r) == "table" and r.rows and r.pal and r.n) then failed = true; return cb(nil) end
      if not pal then
        pal = {}
        for ch, rgb in pairs(r.pal) do pal[ch] = rgb end
      end
      got[#got + 1] = { y = r.y, rows = r.rows }
      if part == 0 then
        n = r.n
        for i = 1, n - 1 do ask(i) end
      end
      if n and #got == n then
        got.pal = pal
        sharp_kept[key] = got
        cb(got)
      end
    end, true)
  end
  ask(0)
end

local function draw_strips(x, y, strips, scale)
  if not ui.image then return end
  for _, st in ipairs(strips) do ui.image(x, y + st.y * scale, st.rows, { palette = strips.pal, scale = scale }) end
end

-------------------------------------------------------------------- words

local function ago(at)
  local now = sys.time()
  if not (now and at) then return nil end
  local s = now - at
  if s < 3600 then return math.max(1, s // 60) .. "m" end
  if s < 86400 then return s // 3600 .. "h" end
  return s // 86400 .. "d"
end

local function clip(s, n)
  if #s <= n then return s end
  return s:sub(1, n - 3) .. "..."
end

local function pill(x, y, w, text)
  ui.rect(x, y, w, 24, { color = BRAND, radius = 9 })
  ui.label(x, y + 4, text, { size = 14, color = 0xffffff, w = w, align = "center" })
end

-------------------------------------------------------------------- state

local posts, seen, idx = {}, {}, 1
local cursor, loading, ended, failed = "0", false, false, nil
local chart, tf_i, chart_timer = nil, 2, nil
local TFS = { "1m", "5m", "1h", "1D" }
local qr_for = nil           -- { url, title, lines }
local back_to = "feed"
local drawn = nil            -- the post drawn on the feed now; a card waiting for its pieces is not it yet
local hold_timer = nil

local function took_feed(page, why)
  loading = false
  if not page then
    failed = "Couldn't load the feed (" .. tostring(why or "no answer") .. ")"
    timer.after(5000, M.load_more)
    on_asset("feed")
    return
  end
  failed = nil
  for _, p in ipairs(page.posts or {}) do
    if not seen[p.id] then
      seen[p.id] = true
      posts[#posts + 1] = p
    end
  end
  if page.next then cursor = page.next else ended = true end
  on_asset("feed")
end

function M.load_more()
  if loading or ended or screen == "off" then return end
  loading = true
  if live_on() then live_ask("feed/" .. cursor, { t = "feed", c = cursor })
  else fetch("/badge/feed?cursor=" .. cursor, took_feed, true) end
end

-------------------------------------------------------------------- video

local video_timer, vpal, vcanvas, vw, vh = nil, nil, nil, 0, 0
local vfor, vfull, vframes = nil, false, 0   -- the post whose video plays, on the whole screen or not
-- Full-screen video: sharp (160 x 108 at 2x, ~90 colours, ~4 frames a second) by default, the closest
-- to the feed's crisp pictures; RIGHT switches to smooth (80 x 54 at 4x, 16 colours, ~8 a second).
local sharp_video = true
local vchars, vstrips = nil, {}

local function stop_video()
  if video_timer then timer.cancel(video_timer); video_timer = nil end
  if vfor and live_on() then live_ask("stop", { t = "stop" }); pending["stop"] = nil end
  vfor, vcanvas, vchars, vstrips = nil, nil, nil, {}
end

-- Draws one packed frame: two pixels a byte, the left one in the high four bits.
local function draw_frame(data)
  if not (vcanvas and vpal) then return end
  vframes = vframes + 1
  local n = vw * vh
  for i = 1, #data do
    local b = string.byte(data, i)
    local k = (i - 1) * 2
    if k < n then vcanvas:pixel(k % vw, k // vw, vpal[(b >> 4) + 1]) end
    if k + 1 < n then vcanvas:pixel((k + 1) % vw, (k + 1) // vw, vpal[(b & 15) + 1]) end
  end
end

-- `full`: the whole screen (smooth 80 x 54 at 4x, or sharp 160 x 108 at 2x), else the card's slot.
local function play_video(p, full)
  if not (p.video and live_on()) then return end
  stop_video()
  vfor, vfull, vframes, vpal = p.id, full, 0, nil
  live_ask("video", { t = "video", i = p.id, s = full and (sharp_video and "sharp" or "full") or "cardsharp" })
  pending["video"] = nil
end

local function video_said(m)
  if m.i ~= vfor then return end
  if m.t == "ve" then
    if vframes == 0 and vfull and screen == "full" then
      ui.clear()
      ui.bg(0x000000)
      ui.label(0, 96, m.why == "busy" and "Too many videos playing. Try again soon." or "This video can't play on the badge.", { size = 14, color = T2, w = ui.W, align = "center" })
    end
    vfor = nil
    return
  end
  if type(m.rows) == "table" and type(m.y) == "number" and vchars and ui.image then
    -- A sharp frame's strip: the badge's own picture drawing reads the rows (20 to a message).
    local i = m.y // 20 + 1
    if vstrips[i] then vstrips[i]:remove() end
    -- Full screen from the top; in the card, over its 300 x 120 picture at (10, 64), so the last
    -- frame stays where the picture was.
    if vfull then vstrips[i] = ui.image(0, 1 + m.y * 2, m.rows, { palette = vchars, scale = 2 })
    else vstrips[i] = ui.image(10, 64 + m.y * 2, m.rows, { palette = vchars, scale = 2 }) end
    vframes = vframes + 1
  elseif type(m.pal) == "table" then
    vpal = m.pal
    if type(m.chars) == "table" then
      vchars = {}
      for ch, rgb in pairs(m.chars) do vchars[ch] = rgb end
    end
    if not vchars and not vcanvas and ui.canvas and type(m.w) == "number" and type(m.h) == "number" then
      vw, vh = m.w, m.h
      if vfull then vcanvas = ui.canvas(0, 1, vw, vh, { scale = 4 })
      else vcanvas = ui.canvas(10, 64, vw, vh, { scale = 4 }) end
    end
  end
end

-------------------------------------------------------------------- answers from the live link

handle_live = function(data)
  local m = data:sub(1, 1) == "{" and json.decode(data) or nil
  if type(m) ~= "table" then
    if vfor then draw_frame(data) end   -- a smooth video frame (binary)
    return
  end
  local t = m.t
  if t == "feed" then
    pending["feed/" .. tostring(m.c)] = nil
    took_feed(m.d, "no answer")
  elseif t == "pic" then
    local key = tostring(m.k) .. "/" .. tostring(m.i)
    pending["pic/" .. key] = nil
    took_pic(key, m.d)
  elseif t == "still" then
    local key = tostring(m.s) .. "/" .. tostring(m.i)
    local chars = {}
    for ch, rgb in pairs(m.chars or {}) do chars[ch] = rgb end
    building[key] = { chars = chars, strips = {} }
  elseif t == "sr" then
    local key = tostring(m.s) .. "/" .. tostring(m.i)
    local b = building[key]
    if b then
      b.strips[#b.strips + 1] = { y = m.y, rows = m.rows }
      -- A full-screen picture fills in as it lands; a card's waits to be drawn whole.
      if m.s == "full" and screen == "full" and posts[idx] and posts[idx].pic == m.i and ui.image then
        ui.image(0, 1 + m.y, m.rows, { palette = b.chars, scale = 1 })
      end
    end
  elseif t == "se" then
    local key = tostring(m.s) .. "/" .. tostring(m.i)
    pending["still/" .. key] = nil
    asked[key] = nil
    local b = building[key]
    building[key] = nil
    if m.ok and b and #b.strips > 0 then keep_native(key, b) else native_failed[key] = true end
    on_asset(key)
  elseif t == "chart" then
    pending["chart/" .. tostring(m.i) .. "/" .. tostring(m.f)] = nil
    if M.took_chart then M.took_chart(m.i, m.f, m.d) end
  elseif t == "v" or t == "ve" then
    video_said(m)
  end
end

-------------------------------------------------------------------- the feed card

-- Our copy of the poster's picture first, X's own second (the phone's order), then their letter.
local function face_of(p)
  local f = p.face and pic("face", p.face)
  if f == false or (f == nil and not p.face) then f = p.fx and pic("face", p.fx) end
  return f
end

local function coin_logo(p)
  return p.coin and p.coin.id and pic("coin", p.coin.id:match(":(.+)$"))
end

-- Asks for every piece a card needs (or notes them kept); true once none is still on its way.
local function card_ready(p)
  local ready = true
  local f = face_of(p)
  if f == nil and (p.face or p.fx) then ready = false end
  if p.coin and p.coin.id and coin_logo(p) == nil then ready = false end
  if p.pic then
    local key = "card/" .. p.pic
    if live_on() and not native_failed[key] then
      if not native[key] then
        want_native(p.pic, "card")
        ready = false
      end
    elseif pic("post", p.pic) == nil then
      ready = false
    end
  end
  return ready
end

local function draw_face(p)
  local f = face_of(p)
  if f then
    draw_pic(10, 8, f, 1)    -- 32 x 32, one picture pixel to one screen pixel (badge.ts PIC_SIZES)
  else
    ui.rect(10, 8, 32, 32, { color = TAG, radius = 16 })
    ui.label(10, 14, p.by:sub(2, 2):upper(), { size = 20, color = T2, w = 32, align = "center" })
  end
end

local function draw_coin_row(p)
  local c = p.coin or {}
  if c.id then
    local logo = coin_logo(p)
    if logo then draw_pic(12, 188, logo, 1) end
    -- Nothing runs under the Buy pill or the note: a long ticker with "Can't be traded yet" beside
    -- it drew one over the other (the owner, 2026-11-15). A line too long at size 20 drops to size
    -- 14; only if it is still too long does the ticker give way, never the market cap. Widths are
    -- estimated: ~11 px a character at size 20, ~7 at size 14.
    local x = logo and 38 or 12
    local right = c.buy and 214 or (c.note and (304 - #c.note * 7) or 310)
    local mc = c.mc or "-"
    local line = "$" .. c.t .. "  " .. mc
    if #line * 11 <= right - x then
      ui.label(x, 187, line, { size = 20, color = T1, w = right - x })
    else
      local room = (right - x) // 7 - #mc - 3
      local t = #c.t <= room and c.t or c.t:sub(1, math.max(3, room - 1)) .. "~"
      ui.label(x, 192, "$" .. t .. "  " .. mc, { size = 14, color = T1, w = right - x })
    end
    if c.buy then pill(222, 186, 88, "Buy")
    elseif c.note then ui.label(right + 2, 192, c.note, { size = 14, color = T2, w = 310 - right - 2, align = "right" }) end
  else
    ui.label(12, 192, c.note or "-", { size = 14, color = T2, w = c.create and 180 or 296 })
    if c.create then pill(196, 186, 114, "Create coin") end
  end
end

local function draw_feed()
  stop_video()
  if hold_timer then timer.cancel(hold_timer); hold_timer = nil end
  ui.clear()
  ui.bg(BG)
  local p = posts[idx]
  drawn = p
  if not p then
    ui.label(0, 96, failed or (ended and "That's every post for today." or "Loading the most viewed..."), { size = 14, color = T2, w = ui.W, align = "center" })
    return
  end
  ui.rect(4, 4, 312, 210, { color = CARD, radius = 10, border = LINE })
  draw_face(p)
  ui.label(50, 4, clip(p.by, 14), { size = 20, color = T1 })
  local when = ago(p.at)
  ui.label(50, 28, p.src .. (when and (" . " .. when) or ""), { size = 14, color = T2 })
  ui.label(196, 6, p.views or "-", { size = 20, color = T1, w = 112, align = "right" })
  ui.label(196, 30, "VIEWS", { size = 14, color = T2, w = 112, align = "right" })

  local words = p.text or (p.why == "not_in_font" and "(written in a script the badge can't show)" or "")
  local full_res = p.pic and native["card/" .. p.pic]
  local small = p.pic and pics["post/" .. p.pic]
  local sharp = p.pic and sharp_kept["cardsharp/" .. p.pic]
  local has_picture = full_res or sharp or small
  if p.pic and (has_picture or small == nil) then
    ui.label(12, 46, clip(words, 40), { size = 14, color = T1, w = 296 })
    if full_res then draw_native(10, 64, full_res)
    elseif sharp then draw_strips(10, 64, sharp, 2)
    elseif small then draw_pic(10, 64, small, 4)
    else ui.rect(10, 64, 300, 120, { color = TAG }) end
    -- Only a video says so, small in the corner: a picture opens full screen on RIGHT unlabelled,
    -- so nothing covers it (the owner, 2026-11-15).
    if p.video then
      ui.rect(214, 160, 92, 20, { color = 0x000000, radius = 6 })
      ui.label(214, 162, "RIGHT: play", { size = 14, color = T1, w = 92, align = "center" })
    end
  else
    ui.label(12, 50, clip(words, 110), { size = 20, color = T1, w = 296 })
  end
  draw_coin_row(p)

  -- The next cards' pieces, so a scroll lands on them whole.
  for i = idx + 1, math.min(#posts, idx + AHEAD) do card_ready(posts[i]) end
  if idx >= #posts - 2 then M.load_more() end
  -- Without the live link the card's picture sharpens over the web once it has sat a moment.
  if p.pic and small and not full_res and not sharp and not live_on() then
    video_timer = timer.after(1000, function()
      video_timer = nil
      if screen == "feed" and posts[idx] == p then
        sharp_pic("cardsharp", p.pic, function(st) if st and screen == "feed" and posts[idx] == p then draw_feed() end end)
      end
    end)
  end
  -- A video plays in the card, in place of its picture, at the picture's size and in ~90 colours
  -- (cardsharp), so there is no drop from the crisp picture to coarse frames (the owner, 2026-11-15:
  -- autoplay on the card, not full screen). It starts decoding as the card lands and plays once the
  -- card has sat CARD_PLAY_MS, so a fast scroll past never starts one. RIGHT still plays it full screen.
  if p.video and live_on() then
    live_ask("prep", { t = "prep", i = p.id, s = "cardsharp" })
    pending["prep"] = nil
    video_timer = timer.after(CARD_PLAY_MS, function()
      video_timer = nil
      if screen == "feed" and posts[idx] == p then play_video(p, false) end
    end)
  end
end

-- Shows card i: at once when its pieces are in, else once they are (or after HOLD_MS), the last card
-- staying on screen meanwhile so nothing is drawn half done.
local function go_card(i)
  idx = i
  if hold_timer then timer.cancel(hold_timer); hold_timer = nil end
  local p = posts[idx]
  if not p or card_ready(p) then return draw_feed() end
  stop_video()
  if not drawn then
    -- Nothing on screen yet (the feed just opened): a word, never half a card.
    ui.clear()
    ui.bg(BG)
    ui.label(0, 96, "Loading...", { size = 14, color = T2, w = ui.W, align = "center" })
  end
  for j = idx + 1, math.min(#posts, idx + AHEAD) do card_ready(posts[j]) end
  hold_timer = timer.after(HOLD_MS, function()
    hold_timer = nil
    if screen == "feed" and drawn ~= posts[idx] then draw_feed() end
  end)
end

-------------------------------------------------------------------- the coin's chart

local function draw_chart()
  stop_video()
  ui.clear()
  ui.bg(BG)
  local c = chart
  local coin = posts[idx] and posts[idx].coin or {}
  local logo = coin.id and pic("coin", coin.id:match(":(.+)$"))
  if logo then draw_pic(4, 2, logo, 2) end
  ui.label(46, 2, "$" .. (c and c.t ~= "" and c.t or coin.t or "-"), { size = 20, color = T1 })
  ui.label(46, 26, clip(c and c.name or "", 26), { size = 14, color = T3 })
  ui.label(200, 2, "MARKET CAP", { size = 14, color = T3, w = 112, align = "right" })
  ui.label(200, 16, (c and c.mc) or coin.mc or "-", { size = 14, color = T1, w = 112, align = "right" })
  ui.label(200, 36, "Liq " .. ((c and c.liq) or "-"), { size = 14, color = T2, w = 112, align = "right" })

  if not c then
    ui.label(8, 96, "Reading the chart...", { size = 14, color = T2 })
  elseif c.kind ~= "read" then
    ui.label(8, 48, "-", { size = 20, color = T1 })
    ui.label(8, 96, c.why == "no_trades_yet" and "No trades on this chart yet." or "The chart couldn't be read. It tries again in 15 s.", { size = 14, color = T2, w = 300 })
  else
    ui.label(8, 46, c.price, { size = 20, color = T1 })
    local up = c.ch >= 0
    ui.label(8, 70, (up and "+" or "") .. string.format("%.2f", c.ch) .. "% " .. c.tf, { size = 14, color = up and UP or DOWN })
    -- 132 x 50 canvas at 2x: 3 canvas pixels a candle, 0..999 to 49..0.
    local cv = ui.canvas(6, 86, 132, 50, { scale = 2, color = "bg" })
    cv:clear(BG)
    local y = function(v) return 49 - (v * 49) // 999 end
    for i, k in ipairs(c.c) do
      local x = (i - 1) * 3
      local col = k[4] >= k[1] and UP or DOWN
      cv:line(x + 1, y(k[2]), x + 1, y(k[3]), col)
      local a, b = y(k[1]), y(k[4])
      if a > b then a, b = b, a end
      cv:rect(x, a, 2, math.max(1, b - a + 1), col)
    end
    local last = c.c[#c.c][4]
    local ly = 86 + y(last) * 2
    ui.label(272, 86, c.top, { size = 14, color = T3 })
    ui.label(272, 176, c.bottom, { size = 14, color = T3 })
    ui.rect(268, ly - 10, 50, 20, { color = DOWN, radius = 3 })
    ui.label(268, ly - 8, c.now, { size = 14, color = 0xffffff, w = 50, align = "center" })
  end
  local x = 6
  for i, name in ipairs(TFS) do
    if i == tf_i then ui.rect(x - 4, 188, 34, 22, { color = TAG, radius = 7 }) end
    ui.label(x - 4, 192, name, { size = 14, color = i == tf_i and T1 or T3, w = 34, align = "center" })
    x = x + 40
  end
  if coin.buy then pill(222, 188, 88, "Buy") end
end

-- A chart answer, from the live link or the web: drawn when it is still the chart on screen.
function M.took_chart(id, tf, c)
  local now = posts[idx] and posts[idx].coin
  if screen ~= "chart" or not (now and now.id == id) or TFS[tf_i] ~= tf then return end
  -- No answer is a chart not read, said as one; the next read in 15 s tries again.
  chart = c or { kind = "unavailable", why = "market_not_read", t = now.t, mc = now.mc }
  draw_chart()
end

local function read_chart()
  local coin = posts[idx] and posts[idx].coin
  if not (coin and coin.id) then return end
  local id, tf = coin.id, TFS[tf_i]
  if live_on() then live_ask("chart/" .. id .. "/" .. tf, { t = "chart", i = id, f = tf })
  else fetch("/badge/chart/" .. enc(id) .. "?tf=" .. tf, function(c) M.took_chart(id, tf, c) end, true) end
end

-------------------------------------------------------------------- the QR to the phone

local function draw_qr()
  stop_video()
  ui.clear()
  ui.bg(BG)
  if ui.qr then ui.qr(10, 12, 150, qr_for.url)
  else ui.label(10, 60, "This badge needs Solana OS 0.5.3 for QR codes.", { size = 14, color = T2, w = 150 }) end
  local coin = posts[idx] and posts[idx].coin or {}
  local logo = qr_for.coin and coin.id and pic("coin", coin.id:match(":(.+)$"))
  if logo then draw_pic(172, 10, logo, 2) end
  ui.label(172, 54, qr_for.title, { size = 20, color = T1, w = 140 })
  ui.label(172, 84, qr_for.lines, { size = 14, color = T2, w = 140 })
  ui.label(172, 180, "Nothing is signed on the badge.", { size = 14, color = T3, w = 140 })
end

-------------------------------------------------------------------- moving between screens

local function show(s)
  stop_video()
  if hold_timer then timer.cancel(hold_timer); hold_timer = nil end
  screen = s
  if chart_timer and s ~= "chart" then timer.cancel(chart_timer); chart_timer = nil end
  if s == "feed" then go_card(idx) elseif s == "chart" then draw_chart() elseif s == "qr" then draw_qr() end
end

-- The full-screen picture over the web, for a badge with no live link (or when the full one failed).
local function full_sharp(p)
  sharp_pic("sharp", p.pic, function(st)
    if screen ~= "full" or posts[idx] ~= p then return end
    ui.clear()
    ui.bg(0x000000)
    if st then draw_strips(0, 1, st, 2)
    else ui.label(0, 96, "The picture couldn't load. Any key: back.", { size = 14, color = T2, w = ui.W, align = "center" }) end
  end)
end

-- Is `key` (a piece that landed) one this post's card shows?
local function belongs(p, key)
  if not p then return false end
  if key == "face/" .. tostring(p.face) or key == "face/" .. tostring(p.fx) then return true end
  if p.pic and (key == "post/" .. p.pic or key == "card/" .. p.pic) then return true end
  return p.coin and p.coin.id and key == "coin/" .. p.coin.id:match(":(.+)$") or false
end

on_asset = function(key)
  if key == "relink" then
    -- The live link is gone for good: what it was asked is asked again over the web.
    for k in pairs(asked) do asked[k] = nil end
    building, loading = {}, false
    if #posts == 0 then M.load_more() end
    if screen == "feed" then drawn = nil; go_card(idx) end
    return
  end
  if screen == "feed" then
    local p = posts[idx]
    if not p then return draw_feed() end
    if drawn ~= p then
      if card_ready(p) then draw_feed()
      elseif not hold_timer then go_card(idx) end
    elseif belongs(p, key) then
      draw_feed()
    end
  elseif screen == "full" then
    local p = posts[idx]
    if p and p.pic and key == "full/" .. p.pic then
      if native_failed[key] then full_sharp(p)
      elseif native[key] then ui.clear(); ui.bg(0x000000); draw_native(0, 1, native[key]) end
    end
  elseif screen == "chart" or screen == "qr" then
    if key:sub(1, 5) == "coin/" then
      if screen == "chart" then draw_chart() else draw_qr() end
    end
  end
end

local function open_buy()
  local c = posts[idx].coin
  qr_for = { coin = true, url = PHONE .. "#/token/" .. enc(c.id), title = "Buy $" .. c.t,
    lines = "Scan with your phone and buy $" .. c.t .. " in Insidor, from your own wallet." }
  back_to = screen
  show("qr")
end

local function open_post()
  local p = posts[idx]
  qr_for = { coin = false, url = PHONE .. "#/post/" .. enc(p.id), title = "Open on phone",
    lines = "Scan to open this post in Insidor." }
  back_to = "feed"
  show("qr")
end

-- The post's video, or else its picture, across the whole screen; any key brings the card back (UP
-- and DOWN also move on). A picture comes at full resolution over the live link, filling in as it
-- lands; in a video, RIGHT switches between smooth and sharp.
local function open_full()
  local p = posts[idx]
  show("full")
  ui.clear()
  ui.bg(0x000000)
  if p.video and live_on() then
    ui.label(0, 100, "Loading the video...", { size = 14, color = T3, w = ui.W, align = "center" })
    play_video(p, true)
    return
  end
  local key = "full/" .. p.pic
  if native[key] then return draw_native(0, 1, native[key]) end
  ui.label(0, 100, "Loading the picture...", { size = 14, color = T3, w = ui.W, align = "center" })
  if live_on() and not native_failed[key] then want_native(p.pic, "full") else full_sharp(p) end
end

M.open_full = open_full

local function open_chart()
  chart = nil
  show("chart")
  read_chart()
  chart_timer = timer.every(CHART_EVERY_MS, read_chart)
end

function M.key(k)
  if screen == "full" then
    if k == "right" and posts[idx] and posts[idx].video and live_on() then
      sharp_video = not sharp_video
      open_full()
      if ui.toast then ui.toast(sharp_video and "Sharp video" or "Smooth video (more frames)") end
      return true
    end
    local to = idx
    if k == "down" and idx < #posts then to = idx + 1 elseif k == "up" and idx > 1 then to = idx - 1 end
    idx = to
    show("feed")
    return true
  end
  if screen == "feed" then
    local p = posts[idx]
    if k == "right" and p and ((p.video and live_on()) or p.pic) then open_full(); return true end
    if k == "down" and idx < #posts then go_card(idx + 1); return true end
    if k == "up" and idx > 1 then go_card(idx - 1); return true end
    if k == "select" and p then
      if p.coin and p.coin.id then open_chart() else open_post() end
      return true
    end
    if k == "back" or k == "left" then M.close(); leave(); return true end
    return true
  elseif screen == "chart" then
    if k == "left" and tf_i > 1 then tf_i = tf_i - 1; chart = nil; draw_chart(); read_chart(); return true end
    if k == "right" and tf_i < #TFS then tf_i = tf_i + 1; chart = nil; draw_chart(); read_chart(); return true end
    if k == "select" and posts[idx].coin.buy then open_buy(); return true end
    if k == "back" then show("feed"); return true end
    return true
  else
    if k == "back" then
      if back_to == "chart" then open_chart() else show("feed") end
      return true
    end
    return true
  end
end

-- Opens the feed where it was left (the same card, the posts already read), and its live link.
-- `on_leave` runs when CANCEL on the feed hands the screen back.
function M.open(on_leave)
  leave = on_leave or function() end
  screen = "feed"
  drawn = nil
  open_link()
  go_card(idx)
  if #posts == 0 then M.load_more() end
end

-- Stops the video, the chart's timer, the live link and every pending draw; what was read is kept.
function M.close()
  stop_video()
  if chart_timer then timer.cancel(chart_timer); chart_timer = nil end
  if hold_timer then timer.cancel(hold_timer); hold_timer = nil end
  screen = "off"
  close_link()
  for k in pairs(asked) do asked[k] = nil end
  building, loading = {}, false
end

return M
