/**
 * The public surface of the logic: seven stages and the constructor they all return.
 *
 * EIGHT NAMES, and the number is the point. A barrel listing eight names is a table
 * of contents; a barrel re-exporting two hundred is fog, and it is how import cycles
 * get created without anyone choosing one. Everything else in this package is a
 * helper that one of these eight calls, and a service that needs a helper directly is
 * a service doing something core should be doing.
 *
 * Every one of these is synchronous, and that is a guarantee rather than a style: a
 * function typed to return a Decision rather than a promise of one cannot suspend,
 * so it cannot fetch, cannot query, cannot call a hosted model, and cannot quietly
 * recompute a feature from data fresher than the vector it logged. Replaying any past
 * decision under a new policy therefore needs no network, no key and no clock — which
 * is what makes the whole learning plan possible.
 *
 * Types come from @insidor/contracts, with one exception noted below. Nothing else is
 * re-exported from here, so there is exactly one place any type in this system is
 * named.
 *
 * ★ AND THEN RANK MADE IT TWELVE, WHICH IS A DECISION RATHER THAN A DRIFT — so it is
 * argued here instead of appearing in a diff as three more lines.
 *
 * The rule above is "everything else is a helper that one of these calls". RANK
 * breaks it, because RANK is three public things and none of them calls another:
 *
 *   rank()          scores ONE subject against ONE incumbent and writes the row.
 *   commitBoard()   takes the whole tick's scores and produces the committed order.
 *   kendallTau()    says how much that order moved since the last tick.
 *
 * The first two are split by rank/heat.ts's candidate isolation, which is a product
 * requirement: a score that could see another candidate would make a past board
 * impossible to reproduce, so the board transition cannot live inside a per-subject
 * stage. It cannot live outside core either — it is the ordering the product ships,
 * and it is the one thing here a client is structurally forbidden from recomputing.
 * The third is a measurement of OUR OWN behaviour rather than of the world, which is
 * exactly why it is core's to compute, the decision log's to hold, and no screen's to
 * render; see rank/stability.ts.
 *
 * `BoardSlot` and `TickScore` come with them, and they are the stated exception to
 * "types come from contracts". They are core's own: a bench row is not a noun the
 * rest of the system knows about, and a caller cannot feed a tick in without them.
 *
 * The wide feature builders are NOT here, deliberately. Each is called at the moment
 * of the decision whose row it rides on, by that stage's own wiring, and a service
 * reaching for `itemFeatures` directly is a service about to write a vector that no
 * decision was ever made against.
 */

export { decide } from './decide.ts';

export { admit } from './admit/stage.ts';
export { reskinned } from './admit/reskin.ts';
export { track } from './track/stage.ts';
export { detect } from './detect/stage.ts';
export { group, joinTarget } from './group/stage.ts';
export { afterMembership, joinMember, owesASeed, seedStory } from './group/membership.ts';
export { withTextHash } from './group/text-carrier.ts';
export { NO_PICTURE_INPUTS, nameKey } from './group/picture.ts';
export { NAME_SPAN_PREFIX, nameCarriers, nameSpanKey, withNameCarriers } from './group/name-span.ts';
export type { PictureInputs } from './group/picture.ts';
/* Narratives: the posts the judge passed, grouped by meaning and one shared detail (group/narrative.ts). */
export { climbPerMinute, coinCallFor, detailOf, foldNarrativeCalls, gainedSeries, totalReachSeries, groupable, groupNarratives, hiddenByOwner, hugeAndClimbing, narrativeCoin, narrativeReach, narrativeShown, narrativeStanding, pairKey, pickFitsNarrative, reachGained, sameSubjectNamed, sharedDetail } from './group/narrative.ts';
/* The early posts: stored posts the regroup could not see, matched back into its narratives (group/narrative-early.ts). */
export { earlyMatches, earlyShortlist } from './group/narrative-early.ts';
export type { EarlyInput, EarlyNarrative } from './group/narrative-early.ts';
/* Every narrative, any age: a new group or a loose post joins the open narrative carrying its video or picture (group/narrative-archive.ts). */
export { archiveJoins, archiveKeeps, archiveSweep, characterAskId, characterAsks, characterJoins } from './group/narrative-archive.ts';
export type { ArchiveCandidate, ArchiveEntry, ArchiveJoin, ArchiveNarrative, ArchivePost, CharacterAsk, SweepNarrative } from './group/narrative-archive.ts';
/* The owner's name for a narrative, any age: a post that says the title he typed joins it (group/narrative-owner-name.ts). */
export { ownerNameJoins, ownerNamePattern } from './group/narrative-owner-name.ts';
export type { NameCandidate, NameJoin, OwnerNamed } from './group/narrative-owner-name.ts';
/* Narratives are permanent: what a regroup may add, create, merge (the owner's) and remove (group/narrative-keep.ts). */
export { keepNarratives, narrativeDead, ownerAdds, ownerMerges, ownerSplits, removedPosts, survivorOf } from './group/narrative-keep.ts';
export type { KeepInput, KeptPass, NarrativeState, OwnerAdd, OwnerSplit } from './group/narrative-keep.ts';
/* A narrative read whole by character and event: which posts a review reads, what leaves, what is hidden, which pairs are asked (group/narrative-review.ts). */
export { characterWords, mergeCandidates, pairId, reviewBatch, reviewHidden, reviewVerdicts } from './group/narrative-review.ts';
export type { MergePair, MergeSubject, ReviewMember } from './group/narrative-review.ts';
/* One story, one narrative: a new group joins the narrative it is the same subject as; a newer duplicate merges into the older (group/narrative-same.ts). */
export { joinExisting, oneFamily, sameSubject, sameSubjectMerges, subjectName, subjectOf, subjectPosts } from './group/narrative-same.ts';
export type { NarrativeSubject, SubjectPost } from './group/narrative-same.ts';
/* The starting post, one story across languages, and the viral floor (group/narrative-origin.ts). */
export { barWindowMs, linkReach, standsOnViralPost, traceStories, withReproductions } from './group/narrative-origin.ts';
export { cjkPieces, contentWords, phrasesOf, rarePhrases, storyWords } from './group/narrative-phrase.ts';
export type { OriginInput, OriginNarrative, OriginTie, StoryMerge, StoryPlan, TracedPost } from './group/narrative-origin.ts';
/* Meme-war posts by the country they name in their own language (group/fight-native.ts). */
export { answerHoldsPair, canonicalCountry, countriesIn, countriesNamed, fightPairsOf, homeLangsByReach, homesOf, joinReachOf, mayBeFightPost, namedWarKeys, phrasePairsOf, planFights, warWords } from './group/fight-native.ts';
export type { FightNarrative, FightPlan, FightPost, PlacedNarrative } from './group/fight-native.ts';
/* The trending order among narratives (group/narrative-trend.ts): order only, never shown. */
export { trendFacts, trendOrder, trendStanding } from './group/narrative-trend.ts';
export type { TrendCoin, TrendFacts, TrendInput, TrendPost, TrendStanding } from './group/narrative-trend.ts';
export type { FormedNarrative, GroupedNarratives, GainedSeries, MemberReach, NarrativeReach, GroupNarrativesInput, NarrativeCallRow, NarrativeCallVerdict, NarrativeCalls, NarrativeCoin, NarrativeCoinCall, NarrativeHide, NarrativeMemberCoin, NarrativePair, NarrativePost, NarrativeShown, NarrativeStanding, PostDetail, ReachPoint, SharedDetailKind, StandingInput } from './group/narrative.ts';
export { qualify, worthJudging } from './qualify/stage.ts';
export { presentationFor } from './qualify/presentation.ts';
export { answerCutoff, answerPolicies, couldPassWithBoost, passesWithSignal, postScore, postScoreReason, withJudgeCutoff } from './qualify/post-score.ts';
export { ADULT, ALWAYS_HELD_KINDS, KIND_LABELS, NEVER_SHOWN_KINDS, NEWS_KINDS, NOT_MEME_MATCH, OWNER_REPEAT, UNWANTED_KINDS, heldKind, isAlwaysHeld, isNewsKind } from './qualify/kinds.ts';
export { closestNot, embedInput, hasWords, heldAsNotMeme, nearestLabelled, ownSourceFirst, postPicture, precedentsFor, precedentsWanted, sourceOfItemId, type LabelledVector, type Neighbour } from './qualify/precedents.ts';
export type { HeldKind, NeverShownKind, NewsKind } from './qualify/kinds.ts';
export type { AnswerSide, BlockCutoff, CryptoSignal, PassRoute, PostScoreReason } from './qualify/post-score.ts';
export { clearsReachBar } from './qualify/reach-bar.ts';
/* The names and accounts the owner keeps turning down (qualify/owner-repeat.ts, store 0183). */
export { accountHeld, accountTallies, repeatCandidates, repeatMatch, repeatName, withoutSpared, type RepeatHold, type RepeatLabel } from './qualify/owner-repeat.ts';
export { clearsEarlyViralBar, clearsViralBar, earlyPace, passesAsViral, viralEligible, type ViralAnswer } from './qualify/viral.ts';
export { coinVouches, type CoinVouchFacts } from './qualify/coin-vouch.ts';
export { forYouJunkBar, junkProbability, junkVerdict, underJunkBar } from './qualify/junk-filter.ts';
export type { HeldOutRow, JunkFit, JunkVerdict } from './qualify/junk-filter.ts';
export type { ReachBar, ReachLevel } from './qualify/reach-bar.ts';
export { SCORE_SIGNALS, postRankScore, postSignals, termInput } from './qualify/post-rank.ts';
export type { PostSignals, RankFacts, ScoreFit, ScoreSignal, ScoreTerm } from './qualify/post-rank.ts';
export { addressesIn, attentionFacts, cashtagsIn, hasCryptoSignal, isCryptoAccount, isShill, isShillText, othersSignal } from './qualify/attention.ts';
export type { AnsweredPost, AttentionFacts, CoinTalk } from './qualify/attention.ts';
export type { PostScore } from './qualify/post-score.ts';
export { resolve } from './resolve/stage.ts';
export { rank } from './rank/stage.ts';

export { commitBoard, committed } from './rank/hysteresis.ts';
export type { BoardSlot, TickScore } from './rank/hysteresis.ts';
export { kendallTau, stabilityState } from './rank/stability.ts';

/**
 * ★ AND THEN THIRTEEN, for a function that decides no verdict and writes no row —
 * so it is argued here rather than appearing in a diff as one more line.
 *
 * `sourceState` is not a stage. It answers "is this source live, dormant or
 * failing", which is a fact about OUR OWN machinery rather than about the world,
 * and by the rule stated for `kendallTau` above that is exactly the kind of thing
 * core computes and no screen re-derives. It is here for the reason everything
 * else here is here: it turns on two thresholds, and a threshold typed into the
 * process that displays it is a threshold nobody can find later.
 *
 * It has two callers with nothing else in common — the process that CALLS the
 * sources, which needs to know whether it is running on nothing, and the process
 * that DRAWS them. Neither may hold its own copy of the rule: two spellings of a
 * three-way call drift, and they drift toward `live`, because that is the branch
 * nobody notices being wrong.
 */
export { liveCount, sourceState } from './sources/state.ts';

/**
 * The "is this ticker taken" rule, for the Create screen. Not a stage and it writes no row;
 * it is here because it turns on two policy numbers, and the line it produces — "You'd be
 * first" — is a claim a person acts on with money.
 */
export { tickerUse } from './create/ticker.ts';
export type { TickerEvidence, TickerUse } from './create/ticker.ts';
/* The Create sheet's name chips, from the judge's names for a post (create/name-ideas.ts). */
export { nameIdeas, tickerFor } from './create/name-ideas.ts';
export type { NameIdea, NameIdeaBars } from './create/name-ideas.ts';
/* The namer: example neighbours, clean guesses, and when a guess is a coin's name (create/name-guess.ts). */
export { cleanGuesses, cleanTicker, exampleShown, guessHit, guessIsCoin, guessesFirst, nameKeyOf, nearestExamples, sameName } from './create/name-guess.ts';
export type { ExampleVector } from './create/name-guess.ts';
/* Whether a feed post's words are sent for translation (translate/need.ts, Policy.translate). */
export { translateNeed, wordLetters } from './translate/need.ts';
export type { TranslateNeed } from './translate/need.ts';

/**
 * A re-read turned into the observations it appends. Not a stage: TRACK decides a read is
 * due, the runner takes it, and this decides what each counter's new rate is — a rule with
 * thresholds, so it lives here and nowhere else.
 */
export { latestCounters, observationsFrom } from './kinetics/readings.ts';
export { rankByVelocity } from './track/velocity.ts';
export type { VelocityRank } from './track/velocity.ts';

/**
 * For You's Trending and Most viewed: one rule for the read service that orders the lists and the
 * runner that keeps their top posts read.
 */
export { gainIn as sortGainIn, runsOf as sortRunsOf, sortOrder, sortPlace, riserPlace, riserSpeeds, trendFloor, trendingList, viewedPlace } from './rank/post-sorts.ts';
export type { GainRun, PostSortBy, SortGroup, SortPlace, SortReading } from './rank/post-sorts.ts';
export { floorSpeed, narrativeSpeeds, narrativeTrending, narrativeTrendingIds } from './rank/narrative-sorts.ts';
export type { HourGain, NarrativePostReadings, NarrativeSpeeds, SteadyNarrative, TrendingNarrative } from './rank/narrative-sorts.ts';

/**
 * The catch-all search's approval floor: what is sent, what each lane aims at, how a pass
 * moves it. Not a stage; a budget lever with policy thresholds, so it lives here.
 */
export { bandFloor, bandWindow, effectiveFloor, langBandWindow, langEveryMs, langPostsPerDay, langShare, langSplitOn, langTarget, laneTargets, laneWindowMin, lateBandCatchUpMin, lateBandEveryMs, lateBandFloor, lateBands, lateLangs, middleLaneDue, middleWindow, nextFloor, sentFloors, sliceCoveredByBands, sliceCoveredByLateBand, sliceCoveredByMiddle, sliceFloor, sliceWindow, slowLaneDue, slowLangs, startFloors } from './sources/feed-floor.ts';
export type { FloorMove, LaneFloors } from './sources/feed-floor.ts';
/** A search lane's own daily cap (Policy LaneCapPolicy): whether an ask fits, and its judging. */
export { laneJudgeUsd, laneMayAsk, paceBetweenPages, pacedDailyUsd, pacedPagesCeilingUsd, rereadAllowanceUsd, searchDayAllowanceUsd, searchDayMayAsk, searchDayMayFinish, searchDayStart } from './sources/lane-cap.ts';
export { approvalsAt, crossingAgeMin, fitGrowthTau, inSearch, missReasonBefore, searchFilter, verdict } from './sources/recall.ts';
export type { DiscoverySettings, LaneSetting, PostFacts as RecallPostFacts, Verdict } from './sources/recall.ts';
export { MISSED_DIAGNOSES, MISSED_FAILURES, crossedBarAt, diagnoseMissed, missedSuggestion } from './learning/missed.ts';
export { outageGapMs, outages, postWindow } from './learning/outage.ts';
export type { Outage, PassRecord, PostWindow } from './learning/outage.ts';
export type { Diagnosed, MissedCase, MissedContext, MissedDiagnosis, MissedFailure, MissedJudgeAnswer, SearchKind, Suggestion, SuggestionInput } from './learning/missed.ts';
export { checkCreatorLink, decideOrigin, earliestByReproduction, earliestBySamePicture, matchCandidates, namesCoin } from './origin/check.ts';
export type { Candidate, CoinFacts, CreatorCheck, CreatorLink, MatchResult, OriginDecision, PostFacts } from './origin/check.ts';
export { mergeHits } from './search/merge.ts';
/* A feed post's coin, by evidence: the projector decides with it and the gold eval scores it,
   so both run the one rule (match/post-coin.ts). */
export { botSign, byEvidence, coinEvidence, compactName, descriptionMatch, linksAccount, matchPostCoin, nameMatch, pictureVerdict, postPictureVerdict, scoreOf, signals as postCoinSignals } from './match/post-coin.ts';
export type { BotSign, CoinEvidence as PostCoinEvidence, CoinSide, MatchBars, NameMatch, PostCoinMatch, PostSide, ProvenBy } from './match/post-coin.ts';
export { postedAddresses } from './match/posted-addresses.ts';
export { bioAddresses } from './match/poster-bio.ts';
export type { PostedAddress } from './match/posted-addresses.ts';
/* The owner's coin calls on a post, folded in order: the projector, the re-tune and the coin-match
   refit read them through this one rule (match/owner-coin-calls.ts). */
export { addressOfCoinId, coinLabelOf, foldCoinCalls } from './match/owner-coin-calls.ts';
export type { CoinCallRow, PostCoinCalls } from './match/owner-coin-calls.ts';
/* "Coin for this story": the owner's confirmed coin on new posts about the same story (match/story-coin.ts). */
export { isCommonWord, postWords, storyCoins, topicWords } from './match/story-coin.ts';
export type { SharedDetail, StoryAnchor, StoryCoin, StoryCoinBars, StoryPost } from './match/story-coin.ts';
/* An older coin's trading against a post's time: the runner measures with it (match/older-coin.ts). */
export { olderCoinRun } from './match/older-coin.ts';
export type { OlderRun, OlderRunBars, VolumeBucket } from './match/older-coin.ts';
/* One post, one coin: the launch-time matcher and the pick by who is buying (match/one-coin.ts),
   and the same rule replayed over stored trade minutes for the replay tool and the weekly refit. */
export { biggestOfName, guessBacked, hashGap, launchMatches, namedInText, oneCoinBars, pickOneCoin, priorCoins, statedNamesOf } from './match/one-coin.ts';
export { statedInText, statesName, type StatedBars } from './match/stated-name.ts';
export { rankRunnerPosts, runnerTies, type RunnerBars, type RunnerCoin, type RunnerMatch, type RunnerPost } from './match/missed-runner.ts';
export { runnerHandover, runsAt, type CoinHour, type HandoverBars, type HandoverCoin, type HandoverHeld, type HandoverOutcome } from './match/runner-handover.ts';
/* A coin whose largest holders hold one same amount is one holder (match/bundle.ts, Policy.oneCoin.bundle). */
export { bundledHolders } from './match/bundle.ts';
/* A cap nobody bought: fewer accounts hold the coin than its cap could rest on, or its curve was made to open high and never rose (match/unbought.ts, Policy.oneCoin.unbought). */
export { holdersOf, neverRose, thinlyHeld, topHeavy, type CurveStand, type UnboughtBars } from './match/unbought.ts';
/* A coin traded by a volume bot: the same wallets and the same buy count minute after minute (match/volume-bot.ts, Policy.oneCoin.volumeBot). */
export { dripRun, volumeBot, washRun, type BotMinute, type DripBars, type VolumeBotBars, type WashBars } from './match/volume-bot.ts';
/* The early pick under $20K, on the launch wave's market readings (match/early-pick.ts, Policy.oneCoin.early). */
export { earlyPick, riseOf, type EarlyBars, type EarlyCoin, type EarlyPick } from './match/early-pick.ts';
export { baselineOf, leaderOf, rivalsOf, storyKey, storyOf, surges, type StoryCap, type StorySurgeBars, type SurgeCoin, type SurgeHour, type SurgeMinute } from './match/story-surge.ts';
export { capAtPost, comebackPostFits, comebackWake, type ComebackBars, type ComebackMinute, type ComebackMiss, type ComebackPost, type ComebackWake } from './match/comeback.ts';
export { postRace, trustedMinutes, type PvpRaceBars, type RaceEvent, type RaceMinute, type RaceMoment } from './match/pvp-race.ts';
export type { Basis as OneCoinBasis, Contender, ExistingCoin, Holder as OneCoinHolder, LaunchMatch, LaunchMatchBars, LaunchSide, MarketFacts, MatchEvidence, MatchPost, OneCoinBars, OneCoinOutcome, OutReason, PriorBars, PriorCoin, Standing as OneCoinStanding, TradeFacts, WaitingReason } from './match/one-coin.ts';
export { coinAt, contendersAt, replayMerit, replayTimeline, scoreReplay, tradesAt } from './match/one-coin-replay.ts';
/* One coin for a one-subject narrative, on every member post (match/narrative-coin.ts). */
export { followsNarrative, oneNarrativeCoin, type NarrativeCoinBars, type NarrativeMember } from './match/narrative-coin.ts';
/* The race: coins made for one post that broke away together, shown together (match/coin-race.ts). */
export { racingCoins } from './match/coin-race.ts';
export type { RaceBars } from './match/coin-race.ts';
/* An older coin the post's own coins name, still trading: listed with the post's coins (match/older-trading.ts). */
export { carriedNames, olderTradingCoins } from './match/older-trading.ts';
export type { OlderCoin, OlderTradingBars, TiedCoin } from './match/older-trading.ts';
/* Whether an older coin may stand on a new post's card, and the coin a post's picture names by its character (match/older-on-card.ts). */
export { characterCoin, olderCoinVerdict, standsOnCard } from './match/older-on-card.ts';
export type { CharacterAnswer, OlderCoinBars, OlderCoinReading, OlderCoinVerdict } from './match/older-on-card.ts';
/* The coin-first route onto For You: what the runner does for a post a running coin links, and whether it joins (match/coin-first.ts). */
export { coinFirstAdmits, coinFirstBars, coinFirstStep, firstTie, inRouteAge } from './match/coin-first.ts';
export type { CoinFirstAdmitFacts, CoinFirstBars, CoinFirstStep, CoinFirstTarget, CoinFirstTie } from './match/coin-first.ts';
/* Which post the coin-first route takes: the original a coin's linked post points at (match/coin-origin.ts); and at the launch, one hop. */
export { follows, isLauncher, pointsAt, promoFollows, promoPointsAt, resolveOrigin } from './match/coin-origin.ts';
export type { AccountCoinFacts, LauncherBars, OriginBars, OriginFacts, OriginHop, OriginLookup, OriginOutcome, PromoFacts } from './match/coin-origin.ts';
/* A post that only points at another account's bigger post: never shown, and its coin goes to the original (match/promotion.ts). */
export { promotionAge, promotionMaxAgeMs, promotionOf, promotionRevives } from './match/promotion.ts';
export type { PromotedCoinHour, PromotedOriginal, PromotionBars } from './match/promotion.ts';
export type { ReplayCase, ReplayCoin, ReplayScore, Timeline, TradeMinute } from './match/one-coin-replay.ts';
export { biggestFirst, groupCoins } from './history/group.ts';
export type { HistoryCoin, HistoryNarrative, PicturePair } from './history/group.ts';
export { RANKS, boughtEarly, earnsRep, goatCount, nextRank, rankFor, rankedUp, seasonOf, standings, votePoints } from './social/rank.ts';
export type { RankId, Standing } from './social/rank.ts';
export { ALERT_KINDS, FEED_KINDS, GROUPED_KINDS, LIST_ONLY, OWNER_ALARM_KINDS, PUSHED_KINDS, SWITCHES, UNCOUNTED_PUSH_KINDS, pushable, defaultPrefs, deliveryFor, groupDue, highestMilestone, isQuiet, normalisePrefs, pacedScope, pacingOf, spentWith, underDailyAllowance, wants } from './notify/alerts.ts';
export type { AlertKind, AlertPrefs, AlertSwitch, Delivery, Pacing, PushedOfKind } from './notify/alerts.ts';
export { dropped, recovered, replayLanguageDrops } from './notify/language-drop.ts';
export type { LanguageDropChange, LanguageDropReplay, LanguageFinds, LanguageNow } from './notify/language-drop.ts';
export { COIN_FEATURES, coinModelFeatures, coinModelProbability, coinModelVerdict, oneHotsOf, standardised, textHints, vectorFits } from './qualify/coin-model.ts';
export type { CoinModelFacts, CoinFeatures, CoinModelFit, CoinModelVerdict } from './qualify/coin-model.ts';
