export type HowItWorksStep = {
  id: 'spot' | 'match' | 'buy'
  stepLabel: string
  desktopTitle: string
  mobileTitle: string
  description: string
}

export const HOW_IT_WORKS_STEPS: HowItWorksStep[] = [
  {
    id: 'spot',
    stepLabel: 'Step 1',
    desktopTitle: 'Spot',
    mobileTitle: 'Spot a Post',
    description:
      'Insidor watches X and TikTok for posts that are taking off and puts them in your feed while they are still climbing, with their views up front.',
  },
  {
    id: 'match',
    stepLabel: 'Step 2',
    desktopTitle: 'Match',
    mobileTitle: 'Match',
    description:
      'When a post goes viral, dozens of copies launch. Insidor shows the most optimal coin for the post. If we can’t tell, we say so.',
  },
  {
    id: 'buy',
    stepLabel: 'Step 3',
    desktopTitle: 'Buy',
    mobileTitle: 'Buy',
    description:
      'Buy the matched coin from the post itself, with the wallet that comes with your account. No coin yet? Watch the post and we alert you when one launches.',
  },
]

export type FaqItem = {
  id: string
  question: string
  answer: string
}

export const INSIDOR_FAQ: FaqItem[] = [
  {
    id: 'what-is-insidor',
    question: 'What is Insidor?',
    answer:
      'Insidor finds posts going viral on X and TikTok and shows you the most optimal Solana coin for each one, often before most people have seen it. You can buy it without leaving the post.',
  },
  {
    id: 'who-can-use',
    question: 'Who can use it?',
    answer:
      'Insidor is invite-only while in beta. Sign up with an invite code from a member, or join the waitlist and we’ll let you in as places open.',
  },
  {
    id: 'most-optimal-coin',
    question: 'How do I know which coin is the most optimal one?',
    answer:
      'Only the coin we have matched to the post gets a Buy button. Coins with a similar name are listed separately and never shown as the coin. When we aren’t sure, we say so and don’t pick one.',
  },
  {
    id: 'no-coin-yet',
    question: 'What if a post doesn’t have a coin yet?',
    answer:
      'It stays in your feed marked “No coin yet”. Add it to your watchlist and you’ll be alerted when a coin launches for it.',
  },
  {
    id: 'non-custodial',
    question: 'Does Insidor hold my funds?',
    answer:
      'No. A Solana wallet is created for you when you sign up. It is yours: you can export the key at any time, and Insidor cannot move your funds.',
  },
  {
    id: 'pricing',
    question: 'How much does it cost?',
    answer:
      'Insidor is free to use. We take a 1% fee on each trade.',
  },
  {
    id: 'where',
    question: 'Where do I use it?',
    answer:
      'In your browser, on desktop or phone.',
  },
  {
    id: 'not-advice',
    question: 'Is this financial advice?',
    answer:
      'No. A matched coin is not a promise it will go up. Memecoins are volatile and you can lose everything you put in.',
  },
]

/*
 * A STAGED EXAMPLE, NOT ANYBODY'S WALLET. These four rows are made up to show what the holdings
 * list looks like; no member holds them and no coin did this. The component that draws them
 * (HoldingsShowcase in LandingShowcases.tsx) labels the card "Example wallet". Draw them anywhere
 * else without that label and a made-up +1,943% reads as a result Insidor produced.
 */
export const SHOWCASE_HOLDINGS = [
  {
    ticker: 'FTR',
    tokenId: 't-21',
    subtitle: '650K · 0.80 in',
    value: '16.34 SOL',
    pnl: '+15.54 SOL (+1,943%)',
    positive: true,
    logo: '/media/coins/c_66844f807f72.jpg',
  },
  {
    ticker: 'NIHAO',
    tokenId: 't-23',
    subtitle: '85.0K · 1.50 in',
    value: '6.67 SOL',
    pnl: '+5.17 SOL (+344%)',
    positive: true,
    logo: '/media/coins/c_f4a113b4dc39.jpg',
  },
  {
    ticker: 'MAXXING',
    tokenId: 't-22',
    subtitle: '3.4M · 0.50 in',
    value: '2.88 SOL',
    pnl: '+2.38 SOL (+476%)',
    positive: true,
    logo: '/media/coins/c_57ec1d277ef0.jpg',
  },
  {
    ticker: 'HERO',
    tokenId: 't-24',
    subtitle: '92.0K · 2.80 in',
    value: '2.57 SOL',
    pnl: '-0.23 SOL (-8%)',
    positive: false,
    logo: '/media/coins/c_541e1446ad8d.jpg',
  },
] as const
