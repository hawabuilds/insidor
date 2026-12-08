import { createContext, useContext, type ReactNode } from 'react'
import { SquareLock01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'

export type ProfileViewer = 'owner' | 'public'

const ProfileViewerContext = createContext<ProfileViewer>('owner')

export function ProfileViewerProvider({
  viewer,
  children,
}: {
  viewer: ProfileViewer
  children: ReactNode
}) {
  return <ProfileViewerContext.Provider value={viewer}>{children}</ProfileViewerContext.Provider>
}

export function useProfileViewer(): ProfileViewer {
  return useContext(ProfileViewerContext)
}

export function PrivateValue({
  size = 'sm',
  pill = false,
  className = '',
}: {
  size?: 'xs' | 'sm' | 'md'
  pill?: boolean
  className?: string
}) {
  const iconSize = size === 'xs' ? 12 : size === 'md' ? 16 : 14
  const textCls = size === 'xs' ? 'text-10 leading-3' : size === 'md' ? 'text-14 leading-4' : 'text-12 leading-4'

  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap text-fg-3 select-none ${textCls} ${
        pill ? 'rounded-pill bg-raised px-2.5 py-1' : ''
      } ${className}`}
    >
      <HugeiconsIcon icon={SquareLock01Icon} size={iconSize} strokeWidth={1.5} className="shrink-0" />
      <span>Private</span>
    </span>
  )
}
