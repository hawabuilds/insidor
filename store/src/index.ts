/**
 * The package's one barrel, because the exports map needs one.
 *
 * It lists what a service wires up and nothing else. If this file ever grows a
 * `export *`, the boundary this package exists to hold becomes a suggestion: a
 * barrel that re-exports everything is how a caller ends up importing a row type
 * and writing SQL somewhere that is not here.
 */

export { createPool, asDb, serialDb, withTransaction, withAdvisoryLock, takeSentTally, DB_ROLE } from './client.ts';
export type { Db, DbRole, PoolOptions } from './client.ts';

export { migrate, loadMigrations, planMigrations } from './migrate.ts';
export type { MigrationFile, MigrateResult } from './migrate.ts';

export { NotImplemented } from './not-implemented.ts';

export { PgItemRepo } from './repo/items.ts';
export type { SharedOriginal, TrackingFacts, TrackingJudgement } from './repo/items.ts';
export { PgAuthorRepo } from './repo/authors.ts';
export { PgObservationRepo } from './repo/observations.ts';
export { PgStoryRepo } from './repo/stories.ts';
/* Narratives (0093): the posts the judge passed, grouped; written by the runner, read by the projector. */
export { FIGHT_SEED_DECLINED, FIGHT_SEED_MODEL, OWNER_TITLE_MODEL, PgNarrativeRepo } from './repo/narratives.ts';
export { JUNK_REASONS, PgNarrativeReviewRepo } from './repo/narrative-review.ts';
export type { DueNarrative, PostOutReason, PostVerdict, PromotionFacts, ReviewRow, ReviewedSubject } from './repo/narrative-review.ts';
export type { FightPostRow, NarrativeCallRecord, NarrativePass, NarrativePostRow, NarrativeStateRow, StoredNarrative } from './repo/narratives.ts';
/* Presentation is a column set, not a field set. The type is exported so the one
   stage that writes a title says so in the vocabulary of this package rather than
   inventing its own — and so nobody is tempted to hang it off Story. */
export type { StoryPresentation } from './repo/stories.ts';
export { PgAssetRepo } from './repo/assets.ts';
export { PgDecisionRepo, featureHash } from './repo/decisions.ts';
export { PgBackfillRepo } from './repo/backfill.ts';
export { PgCoinUniverseRepo } from './repo/coin-universe.ts';
export type { AgedCoin, CoinMetadataRow, CoinToCheck, LookupTerm, NamingPost, PostCoinPicture, StandingRow, UnreadCoin } from './repo/coin-universe.ts';
export { PgOlderCoinRepo } from './repo/older-coin.ts';
export { fromBits, missingTable, PgImageHashRepo, toBits } from './repo/image-hash.ts';
export type { DuePicture, PictureNeighbour } from './repo/image-hash.ts';
/* One post, one coin (0113, with 0112's trade feed when it is there): the runner's matcher and rule, and the tools. */
export { PgAdultPostRepo } from './repo/adult-posts.ts';
export { PgOneCoinRepo } from './repo/one-coin.ts';
export { PgMissedRunnerRepo, runnerKey, type RunnerCoinRow, type RunnerPostRow } from './repo/missed-runners.ts';
export { PgCoinFirstRepo } from './repo/coin-first.ts';
export type { AccountCoinRow, CoinFirstRecord, CoinFirstRole, CoinFirstRow, CoinFirstWrite, CoinOriginPost, CoinOrigins, CoinTie } from './repo/coin-first.ts';
export { PgChartRepo } from './repo/coin-chart.ts';
export { PgCandleCapRepo } from './repo/candle-caps.ts';
export type { CandleCap } from './repo/candle-caps.ts';
export { PgStorySurgeRepo } from './repo/story-surge.ts';
export type { BurstMinute, CoinClose, StoryTie } from './repo/story-surge.ts';
export { PgComebackRepo } from './repo/comeback.ts';
export type { ComebackCandle, ComebackPair, ComebackRecord, KeyWakePair } from './repo/comeback.ts';
export { PgPvpRaceRepo } from './repo/pvp-race.ts';
export type { PushedPost, PvpRaceRecord, RaceCandle } from './repo/pvp-race.ts';
export { PgAppScreenshotRepo } from './repo/app-screenshot.ts';
export type { AppNarrativeShare, AppScreenshotCheck, NearPicture, UnembeddedPicture } from './repo/app-screenshot.ts';
export type { CandleDeltaWrite, ChartCoinWrite, ChartWrite, LaunchOpenWrite } from './repo/coin-chart.ts';
export { PgSmartWalletRepo } from './repo/smart-wallets.ts';
export type { SmartWalletRules, SmartWalletRun } from './repo/smart-wallets.ts';
export { PgTradeFeedRepo } from './repo/trade-feed.ts';
export type { CoverWrite, FeedDay, OpeningWrite, TradeFeedWrite, TradeMinuteWrite, TradeStateWrite, UnmeasuredReason, WatchedCoin } from './repo/trade-feed.ts';
export type { CandidateRow, ExistingCoinRow, MinuteRow, PickKind, PickWrite, PriorCoinRow, RecentLaunch, RecentPost, StoredPick, TradeRollup } from './repo/one-coin.ts';
export type { DueOlderCoin, FoundOlderCoin, OlderCoinReading } from './repo/older-coin.ts';
export { PgCryptoAttentionRepo } from './repo/crypto-attention.ts';
export type { AttentionRow, DueAttention } from './repo/crypto-attention.ts';
export { PgPostRefillRepo } from './repo/post-refill.ts';
export { PgReadingsRepo, type ReadingCandidate } from './repo/readings.ts';
/* Posts a re-read stopped returning, and the ones known deleted (0131, services/runner work/gone-posts.ts). */
export { PgGonePostRepo, type UnreturnedPost } from './repo/gone-posts.ts';
export type { RefillDue } from './repo/post-refill.ts';
export type { BackfilledPost, BackfillRun, BackfillVia } from './repo/backfill.ts';
export { PgFeedFloorRepo } from './repo/feed-floor.ts';
export { PgLaneSpendRepo } from './repo/lane-spend.ts';
export { LINKED_DUE_SQL, PgLinkedRereadRepo, type LinkedRereadDue } from './repo/linked-reread.ts';
export { PgLanguageFindsRepo, type LanguageBucket } from './repo/language-finds.ts';
export { PgDiskSampleRepo, type DiskSample } from './repo/disk-samples.ts';
/* The quote search's posts (Policy.feed.reproductions): big accounts' held posts past a like floor. */
export { PgQuoteTargetRepo, type QuoteTarget } from './repo/quote-targets.ts';
/* The account watch's accounts (Policy.feed.accountWatch): accounts whose viral posts were coined again and again. */
export { PgWatchAccountRepo, type WatchAccount } from './repo/watch-accounts.ts';
export { PgJudgeShadowRepo } from './repo/judge-shadow.ts';
export { PgViralMomentRepo, type StoredViral, type ViralDue, type ViralRecord } from './repo/viral-moment.ts';
export { PgResurfacingRepo, type ResurfaceAsk, type StoredShare } from './repo/resurfacing.ts';
export type { ShadowPair } from './repo/judge-shadow.ts';
export { PgOwnerAlertRepo } from './repo/owner-alerts.ts';
export { PgKeyPeopleRepo, type KeyPostAnswer } from './repo/key-people.ts';
export { PgMakerCoinRepo, type AddressPost, type MakerCoinedPost } from './repo/maker-coin.ts';
export type { OwnerAlert } from './repo/owner-alerts.ts';
export { PgRecallRepo } from './repo/recall.ts';
export { PgFinderRepo } from './repo/finders.ts';
export type { CoinedPost, CoinPostLink, CoinVouchRow, FreshCoin, PromoPostFacts, SearchWord, ShortLinkCandidate } from './repo/finders.ts';
export { PgCoinedVideoRepo } from './repo/coined-videos.ts';
export type { CoinedVideo, CoinedVideoFetch, ShortVideoTuning } from './repo/coined-videos.ts';
export { PgMissedPostRepo } from './repo/missed-posts.ts';
export type { HeldPost, MissedJudgement, MissedOutcome, MissedPostFacts, MissedRow, NamedCoin, QueuedMissedPost } from './repo/missed-posts.ts';
export { PgLearningRepo } from './repo/learning.ts';
export type { AppliedExamples, CoinedPostRow, ExamplesVersion, GoldAddition, MissedPost, OwnerNameCall, OwnerPostCall, RecallOrigin, RetuneOutcome } from './repo/learning.ts';
export type { GrowthPair, LaneMeasured, RecallDay, RecallRow, RecallRun } from './repo/recall.ts';
export { PgImageEmbeddingRepo } from './repo/image-embeddings.ts';
export { PgPictureCharacterRepo } from './repo/picture-characters.ts';
export type { PictureCharacterRow } from './repo/picture-characters.ts';
export { PgImagePairRepo } from './repo/image-pairs.ts';
export { PgJudgeStageRepo, SHADOW as JUDGE_STAGE_SHADOW } from './repo/judge-stage.ts';
export type { JudgeStage, JudgeStageName } from './repo/judge-stage.ts';
export { PgCoinPostCheckRepo } from './repo/coin-post-check.ts';
export type { CoinPostDue } from './repo/coin-post-check.ts';
export type { ImageMatch, UnembeddedImage } from './repo/image-embeddings.ts';
export { PgCoinVectorRepo } from './repo/coin-vectors.ts';
export type { CoinVectorKey } from './repo/coin-vectors.ts';
export { PgJudgementRepo, PgPostJudgementRepo } from './repo/judgements.ts';
export type { ReusableAnswer } from './repo/judgements.ts';
export { PgLabelRepo } from './repo/labels.ts';
export type { LabelKey } from './repo/labels.ts';
export { PgStageRunRepo } from './repo/runs.ts';
/* Per-source health. Written by whoever calls a source, read by the projector — the
   two halves of the one fact the app cannot fetch for itself, because both of its
   ingredients live where the app's role has no USAGE. */
export { PgSourceHealthRepo } from './repo/sources.ts';
/* The spend ledger. Read once at boot to seed the meter's tally and written behind
   every recorded call — which is the whole of "a restart is not a fresh day's budget".
   Without this export the cap in policy means "per process lifetime". */
export { PgSpendRepo } from './repo/spend.ts';
export type { CallBucket } from './repo/spend.ts';
export type { StageRunClose } from './repo/runs.ts';
export { PgHistoryRepo } from './repo/history.ts';
export { PgJobFileRepo } from './repo/job-files.ts';
export { PgCoinedPictureRepo } from './repo/coined-pictures.ts';
export { LABEL_RANK, PgLabelEmbeddingRepo, mergeLabels } from './repo/label-embeddings.ts';
export { CURRENT_COIN_CALLS, PgOwnerCoinCallRepo } from './repo/owner-coin-calls.ts';
export { notReviewedDays, PgOwnerSeenRepo, seenOutcome } from './repo/owner-seen.ts';
export type { ReviewGuard, SeenDay, SeenFacts, SeenOutcome, SeenRow } from './repo/owner-seen.ts';
export type { StoredCoinCall } from './repo/owner-coin-calls.ts';
export { PgPostEmbeddingRepo } from './repo/post-embeddings.ts';
export { heldOutTable, PgJunkFilterRepo } from './repo/junk-filter.ts';
export { PgCoinModelRepo } from './repo/coin-model.ts';
export type { AppliedCoinModel, CoinFactRow, CoinModelFitRow, CoinModelScore, FirstAnswer, ToScore } from './repo/coin-model.ts';
export type { AppliedJunkFit, HeldOutTableRow, JunkFitRow, JunkSkip, PostVector } from './repo/junk-filter.ts';
export { PgNameExampleRepo, PgNameGuessRepo } from './repo/name-examples.ts';
export type { NameCandidate, NameExampleSource, NamePair, StoredExample } from './repo/name-examples.ts';
export { PgTranslationRepo } from './repo/translations.ts';
export type { TranslateCandidate, TranslationRow } from './repo/translations.ts';
export type { LabelKind, LabelledPost, StoredLabel } from './repo/label-embeddings.ts';
export { FEED_REJECTION_REASONS, PgFeedRejectionRepo } from './repo/feed-rejections.ts';
export type { FeedRejection, FeedRejectionReason } from './repo/feed-rejections.ts';
export { FEED_HISTORY_RETENTION_MS, recordFeedHistory } from './repo/feed-history.ts';
export type { FeedHistoryOutcome } from './repo/feed-history.ts';
export type { JobFile } from './repo/job-files.ts';
export type { HistoryGap, HistoryOriginPost, PastNarrative, PendingNarrative, SpendRow, SpendStep } from './repo/history.ts';
