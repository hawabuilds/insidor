import type { PostSource } from '@/types/domain'

const ASSETS = '/assets'

export const assetIcons = {
  logo: `${ASSETS}/logo.svg`,
  logoMark: `${ASSETS}/logo-mark.svg`,
  logoWordmark: `${ASSETS}/logo-wordmark.svg`,
  home: `${ASSETS}/57513.svg`,
  layers: `${ASSETS}/d9012.svg`,
  coins: `${ASSETS}/c2c0d.svg`,
  starNav: `${ASSETS}/d6ef8.svg`,
  search: `${ASSETS}/07a59.svg`,
  wallet: `${ASSETS}/10850.svg`,
  bell: `${ASSETS}/b2f9e.svg`,
  comment: `${ASSETS}/7ab42.svg`,
  heart: `${ASSETS}/2792f.svg`,
  repeat: `${ASSETS}/9cca6.svg`,
  eye: `${ASSETS}/dd108.svg`,
  analytics: `${ASSETS}/analytics.svg`,
  star: `${ASSETS}/6df95.svg`,
  share: `${ASSETS}/aa6cf.svg`,
  postShare: `${ASSETS}/aa6cf.svg`,
  sharePnl: `${ASSETS}/share-01.svg`,
  caret: `${ASSETS}/ff8a2.svg`,
  walletBuy: `${ASSETS}/6645a.svg`,
  timer: `${ASSETS}/3d426.svg`,
  x: `${ASSETS}/94563.svg`,
  tiktok: `${ASSETS}/fcb03.svg`,
  gallery: `${ASSETS}/db4b2.svg`,
  video: `${ASSETS}/fc3bd.svg`,
  editProfile: `${ASSETS}/edit-02.svg`,
  galleryEdit: `${ASSETS}/gallery-edit.svg`,
  galleryExport: `${ASSETS}/gallery-export.svg`,
  cal: `${ASSETS}/cal.svg`,
  link: `${ASSETS}/link.svg`,
} as const

export type AssetIconName = keyof typeof assetIcons

export function AssetIcon({ name, size, className = '' }: { name: AssetIconName; size: number; className?: string }) {
  if (name === 'search') {
    return (
      <span className={`inline-flex shrink-0 items-center justify-center ${className}`} style={{ width: size, height: size }} aria-hidden>
        <svg viewBox="0 0 20 20" width={size} height={size} fill="none" className="block size-full">
          <path
            d="M17.5 9.58333C17.5 13.9556 13.9556 17.5 9.58333 17.5C5.21108 17.5 1.66667 13.9556 1.66667 9.58333C1.66667 5.21108 5.21108 1.66667 9.58333 1.66667C13.9556 1.66667 17.5 5.21108 17.5 9.58333Z"
            stroke="#5E5E5E"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M18.3333 18.3333L16.6667 16.6667"
            stroke="#5E5E5E"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    )
  }
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${className}`} style={{ width: size, height: size }} aria-hidden>
      <img src={assetIcons[name]} alt="" className="size-full object-contain" draggable={false} />
    </span>
  )
}

const walletLogos: Record<string, string> = {
  phantom: `${ASSETS}/wallets/phantom.svg`,
  solflare: `${ASSETS}/wallets/solflare.svg`,
  backpack: `${ASSETS}/wallets/backpack.svg`,
}

export function WalletLogo({ name, size = 20, className = '' }: { name: string; size?: number; className?: string }) {
  const src = walletLogos[name.trim().toLowerCase()]
  if (!src) return <AssetIcon name="wallet" size={size} className={className} />
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${className}`} style={{ width: size, height: size }} aria-hidden>
      <img src={src} alt="" className="size-full object-contain" draggable={false} />
    </span>
  )
}

export function Logo({
  height = 24,
  variant = 'full',
  className = '',
}: {
  height?: number
  variant?: 'full' | 'mark' | 'wordmark'
  className?: string
}) {
  if (variant === 'mark') {
    return (
      <img
        src={assetIcons.logoMark}
        alt="Insidor"
        className={className}
        style={{ height, width: (height * 24.1188) / 24 }}
        draggable={false}
      />
    )
  }
  if (variant === 'wordmark') {
    return (
      <img
        src={assetIcons.logoWordmark}
        alt="Insidor"
        className={className}
        style={{ height, width: (height * 66.38) / 18.228 }}
        draggable={false}
      />
    )
  }
  return (
    <img
      src={assetIcons.logo}
      alt="Insidor"
      className={className}
      style={{ height, width: (height * 100) / 24 }}
      draggable={false}
    />
  )
}

export function LogoMark({ size = 24, className = '' }: { size?: number; className?: string }) {
  return <Logo height={size} variant="mark" className={className} />
}

export function PlatformIcon({ platform, size = 10, className = 'text-fg-5' }: { platform: PostSource; size?: number; className?: string }) {
  if (platform === 'x') {
    return (
      <span className={`inline-flex shrink-0 items-center justify-center ${className}`} style={{ width: size, height: size }} aria-hidden>
        <svg viewBox="0 0 10 10" width={size} height={size} fill="currentColor" className="block">
          <path d="M7.875 0H9.41L6.06 4.25556L10 10H6.915L4.5 6.48889L1.74 10H0.2L3.785 5.44444L0 0H3.165L5.345 3.20556L7.875 0ZM7.335 8.98333H8.185L2.7 0.966667H1.79L7.335 8.98333Z" />
        </svg>
      </span>
    )
  }
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${className}`} style={{ width: size, height: size }} aria-hidden>
      <svg viewBox="0 0 8 9.01" width={size * 0.88} height={size} fill="currentColor" className="block">
        <path d="M6.23 1.41C5.88829 1.01976 5.69995 0.5187 5.7 0H4.155V6.2C4.14333 6.5356 4.00176 6.85354 3.76015 7.08675C3.51855 7.31996 3.1958 7.4502 2.86 7.45C2.51609 7.44868 2.18671 7.31113 1.94399 7.06748C1.70128 6.82382 1.565 6.49392 1.565 6.15C1.56526 5.94647 1.61331 5.74585 1.70528 5.56428C1.79724 5.38271 1.93055 5.22527 2.09448 5.10464C2.2584 4.98401 2.44836 4.90355 2.64907 4.86974C2.84977 4.83593 3.0556 4.84972 3.25 4.91V3.33C3.12073 3.31274 2.99042 3.30438 2.86 3.305C2.2959 3.30302 1.7439 3.46849 1.27391 3.78044C0.803917 4.0924 0.43707 4.53681 0.219826 5.05741C0.00258166 5.578 -0.0552866 6.15135 0.0535494 6.70485C0.162385 7.25836 0.43303 7.76711 0.831208 8.16669C1.22939 8.56627 1.73719 8.8387 2.29031 8.94948C2.84342 9.06026 3.41697 9.00441 3.93833 8.789C4.45968 8.57359 4.90538 8.2083 5.21899 7.73941C5.53259 7.27051 5.7 6.7191 5.7 6.155V3.005C6.3265 3.45493 7.07868 3.69632 7.85 3.695V2.15C7.54267 2.15021 7.23891 2.08423 6.95936 1.95654C6.67982 1.82884 6.43106 1.64244 6.23 1.41Z" />
      </svg>
    </span>
  )
}
