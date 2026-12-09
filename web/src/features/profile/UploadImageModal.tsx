import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { AssetIcon } from '@/components/ui/Icon'
import { Dialog } from '@/components/ui/Overlay'
import { Squircle } from '@/components/ui/Squircle'
import { ImageCrop, type ImageCropHandle } from './ImageCrop'

export type UploadImageMode = 'avatar' | 'banner'

const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const MAX_BYTES = 5 * 1024 * 1024

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function UploadImageModal({
  open,
  mode,
  onClose,
  onSave,
}: {
  open: boolean
  mode: UploadImageMode
  /** What is shown now; kept for callers, a new pick is always a change once framed. */
  currentSrc?: string
  onClose: () => void
  onSave: (src: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [uploadedFile, setUploadedFile] = useState<{ name: string; size: number; src: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const cropRef = useRef<ImageCropHandle>(null)

  const isAvatar = mode === 'avatar'

  useEffect(() => {
    if (!open) return
    setDragging(false)
    setUploadedFile(null)
    setError(null)
  }, [open, mode])

  const processFile = (file: File | undefined) => {
    if (!file) return
    setError(null)
    if (!ALLOWED_MIME.has(file.type)) {
      setError('Please choose a PNG, JPG, WEBP, or GIF image.')
      return
    }
    if (file.size > MAX_BYTES) {
      setError('Image must be 5 MB or smaller.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setUploadedFile({ name: file.name, size: file.size, src: reader.result })
      }
    }
    reader.readAsDataURL(file)
  }

  const hasChanges = !!uploadedFile

  return (
    <Dialog open={open} onClose={onClose} width={500}>
      <div className="px-6 pt-6 pb-6">
        <div className="min-w-0">
          <h2 className="text-18 font-normal leading-6 text-fg lg:font-medium">
            {uploadedFile
              ? isAvatar
                ? 'Position your profile image'
                : 'Position your banner'
              : isAvatar
                ? 'Upload your profile image'
                : 'Upload your banner image'}
          </h2>
          <p className="mt-1.5 text-12 leading-4 text-fg-3">
            {uploadedFile
              ? 'What is inside the frame is what people will see.'
              : isAvatar
              ? 'Choose an image that will appear everywhere in Insidor.'
              : 'Choose a wide image to personalize the top of your profile.'}
          </p>
        </div>

        <div className="mt-5">
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              processFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />

          {uploadedFile ? (
            <div className="flex flex-col gap-4">
              <ImageCrop ref={cropRef} src={uploadedFile.src} shape={isAvatar ? 'avatar' : 'banner'} />
              <div className="flex items-center gap-2 text-12 leading-4">
                <span className="min-w-0 truncate font-normal text-fg lg:font-medium">{uploadedFile.name}</span>
                <span className="shrink-0 text-fg-3">{formatBytes(uploadedFile.size)}</span>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="ml-auto inline-flex shrink-0 items-center rounded-pill bg-raised px-3 py-1 text-12 text-fg-2 transition-colors hover:bg-raised-hover hover:text-fg"
                >
                  Choose another
                </button>
              </div>
            </div>
          ) : (
            <Squircle
              cornerRadius={24}
              desktopCornerRadius={16}
              cornerSmoothing={0.6}
              stroke={dragging ? 'var(--color-accent)' : 'var(--color-line-strong)'}
              strokePosition="inside"
              className="overflow-hidden"
            >
              <div
                role="button"
                tabIndex={0}
                onClick={() => inputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    inputRef.current?.click()
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault()
                  if (!dragging) setDragging(true)
                }}
                onDragLeave={(e) => {
                  e.preventDefault()
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragging(false)
                  processFile(e.dataTransfer.files?.[0])
                }}
                className={`relative flex min-h-40 cursor-pointer flex-col items-center justify-center px-5 py-7 text-center transition-[border-color,background-color] duration-150 ${
                  dragging
                    ? 'bg-accent-soft'
                    : 'bg-canvas hover:bg-surface-hover'
                }`}
              >
                {
                  <>
                    <div className="relative flex size-10 items-center justify-center rounded-full bg-raised">
                      <AssetIcon name="galleryExport" size={20} />
                      {dragging && (
                        <span className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full bg-up text-on-inverse">
                          <Plus className="size-2.5" strokeWidth={2.5} />
                        </span>
                      )}
                    </div>
                    <div className="mt-3 text-14 font-normal leading-4 text-fg lg:font-medium">
                      {dragging ? 'Drop your image here' : 'Click or drag and drop to upload your file'}
                    </div>
                    <div className="mt-1.5 text-12 leading-4 text-fg-3">PNG, JPG, WEBP, GIF (Max 5 MB)</div>
                  </>
                }
              </div>
            </Squircle>
          )}

          {error && <p className="mt-2 text-12 leading-4 text-down">{error}</p>}
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-11 items-center justify-center rounded-pill border border-line-strong bg-transparent text-14 leading-4 font-normal text-fg-2 transition-colors hover:bg-raised hover:text-fg lg:h-10 lg:min-h-0"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!hasChanges}
            onClick={() => {
              if (!uploadedFile) return
              onSave(cropRef.current?.cropped() ?? uploadedFile.src)
              onClose()
            }}
            className={`flex min-h-11 items-center justify-center rounded-pill text-14 leading-4 font-normal transition-[background-color,color,transform] duration-150 lg:h-10 lg:min-h-0 ${
              hasChanges
                ? 'bg-accent text-fg hover:bg-accent-hover active:scale-[0.98]'
                : 'cursor-not-allowed bg-raised text-fg-4'
            }`}
          >
            Save image
          </button>
        </div>
      </div>
    </Dialog>
  )
}
