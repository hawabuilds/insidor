import { useEffect, useState } from 'react'

export function useInitialLoad(ms = 480): boolean {
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const t = window.setTimeout(() => setLoading(false), ms)
    return () => window.clearTimeout(t)
  }, [ms])

  return loading
}
