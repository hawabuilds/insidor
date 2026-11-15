-- INSIDOR ON THE BREAKPOINT BADGE: a teammate's own screen, held up mid-conversation, and behind it
-- the Insidor feed to scroll and watch (lib/feed.lua).
--
-- Two modes, one app. The app opens on the teammate's screen: the Insidor keyhole on violet, its eye
-- looking round, and a QR to their scan page (insidor.app/c/<slug>: follow them on X, join the
-- Telegram, open Insidor with their code). SELECT (or RIGHT) opens the feed; CANCEL on the feed comes
-- back here, and CANCEL here leaves the app. Everything still on the screen is one picture,
-- art/bg.png; the eye is art/eye.gif, played over the keyhole. Both are drawn per teammate by
-- tools/badge-pack.mjs (badge/render.html), because the badge cannot draw the logo's gradients or
-- smooth text itself.
--
-- ★ THE APP STORE COPY HAS NO TEAMMATE. Published as it sits in badge/insidor (no me.json, no
-- art/bg.png), a badge that installs it from the store opens on Insidor's own screen instead: the
-- Keyhole Eye in the middle looking left and right, INSIDOR under it (art/store-*, drawn by
-- tools/badge-store.mjs and badge/render-store.html). LEFT there shows the join page, a QR to
-- insidor.app/i/BREAKPOINT; SELECT opens the same feed. A teammate's copy (badge/out/<slug>) adds
-- their pictures and me.json on top and opens on their screen.
--
-- ★ THE EYE AND THE LIGHTS SHARE ONE CLOCK. The GIF is told to play once, and this file starts it
-- again the moment it ends, so the LEDs (lit while the eye is open, dark while it is gone) never
-- drift from it however long the badge is worn. It restarts on the GIF's end, not every LOOP_MS:
-- the badge reads and decodes each frame as it plays, so the GIF runs longer there than its 6.4 s,
-- a play() while it still runs does nothing, and the eye sat black ~3 s waiting for the next one
-- (the owner, 2026-11-15). Each loop's real length is measured and the lights follow it. The
-- lights are off while the feed is open.
--
-- ★ THE QR IS IN THE PICTURE. It was read back from bg.png before the file was written, so a badge
-- never needs its link typed in; to change where it points, redraw, never edit here. A badge too old
-- for pictures (Solana OS below 0.5.9) shows the same link as a plain QR.

local feed = require("lib.feed")

local LOOP_MS = 6400 -- the teammate's and the store's eye loop alike (render.html, render-store.html)
local EYE_X, EYE_Y = 45, 36 -- where render.html cut the eye's window from the keyhole
local VIOLET = { 0x7c, 0x4d, 0xff }

local JOIN = "https://insidor.app/i/BREAKPOINT" -- tools/badge-store.mjs JOIN_URL; the code must exist

local mode = "badge" -- badge | join | feed
local eye, t = nil, 0
local loop_ms = LOOP_MS -- the eye's loop as this badge really plays it, measured each time it ends
local me = fs.json("me.json") or {}
local pictures = ui.image and ui.anim
local teammate = pictures and me.slug and fs.exists("art/bg.png")
local store = pictures and not teammate and fs.exists("art/store-bg.png") and (fs.json("art/store.json") or nil)

local function show_badge()
  mode = "badge"
  ui.clear()
  eye, t = nil, 0
  if teammate then
    ui.image(0, 0, "art/bg.png")
    eye = ui.anim(EYE_X, EYE_Y, "art/eye.gif", { loop = false })
  elseif store then
    ui.image(0, 0, "art/store-bg.png")
    eye = ui.anim(store.eyeX, store.eyeY, "art/store-eye.gif", { loop = false })
  else
    -- A badge too old for pictures: the same two choices, in the badge's own drawing.
    ui.bg(0x6d3df0)
    local link = me.slug and ("https://insidor.app/c/" .. me.slug) or JOIN
    if ui.qr then ui.qr(70, 8, 180, link) end
    ui.label(0, 194, "Insidor  -  SELECT for the feed", { size = 14, w = ui.W, align = "center", color = 0xffffff })
  end
end

-- The join page: a QR to Insidor with the event's invite code (the store copy's LEFT).
local function show_join()
  mode = "join"
  ui.clear()
  eye = nil
  if led then led.fill(VIOLET[1], VIOLET[2], VIOLET[3]) end
  if store then
    ui.image(0, 0, "art/store-join.png")
  else
    ui.bg(0x6d3df0)
    if ui.qr then ui.qr(70, 8, 180, JOIN) end
    ui.label(0, 194, "Scan to join Insidor: code BREAKPOINT", { size = 14, w = ui.W, align = "center", color = 0xffffff })
  end
end

-- When the eye closes, as parts of the loop: the teammate GIF's (render.html), or the store GIF's,
-- which store.json gives (render-store.html closes later, so the eye is gone only briefly).
local close_from, close_to = 0.80, 0.85
if store and type(store.close) == "table" then close_from, close_to = store.close[1], store.close[2] end

-- How open the eye is at a point in the loop, 0..1: the same beats as the GIF (open, blink at
-- 60%, close, gone to the end), eased by hand. Only the LEDs read it.
local function openness(p)
  if p < 0.07 then return p / 0.07 end
  if p < 0.60 then return 1 end
  if p < 0.62 then return 1 - (p - 0.60) / 0.02 * 0.95 end
  if p < 0.65 then return 0.05 + (p - 0.62) / 0.03 * 0.95 end
  if p < close_from then return 1 end
  if p < close_to then return 1 - (p - close_from) / (close_to - close_from) end
  return 0
end

function on_tick(ms)
  if mode ~= "badge" then return end
  t = t + ms
  if eye and eye.playing then
    if not eye:playing() then
      if t > LOOP_MS / 2 then loop_ms = t end
      t = 0
      eye:play()
    end
  elseif t >= LOOP_MS then
    -- A badge without playing(): the old fixed clock.
    t = t % LOOP_MS
    if eye then eye:play() end
  end
  if led then
    local f = 0.15 + 0.85 * openness(math.min(1, t / loop_ms))
    led.fill(math.floor(VIOLET[1] * f), math.floor(VIOLET[2] * f), math.floor(VIOLET[3] * f))
  end
end

function on_key(k)
  if mode == "feed" then return feed.key(k) end
  if mode == "join" then
    if k == "select" then
      mode = "feed"
      if led then led.off() end
      feed.open(show_badge)
    else
      show_badge()
    end
    return true
  end
  if k == "left" and not teammate then
    show_join()
    return true
  end
  if k == "select" or k == "right" then
    mode = "feed"
    if led then led.off() end
    feed.open(show_badge)
    return true
  end
  return k ~= "back" -- CANCEL on the teammate's screen leaves the app
end

function on_exit()
  feed.close()
  if led then led.off() end
end

show_badge()
