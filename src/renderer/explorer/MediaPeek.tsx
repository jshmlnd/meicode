import { useEffect, useState } from 'react'
import { useReducedMotion } from '@/components/use-reduced-motion'
import { mediaType } from '../../shared/media'

/** A small look at an image or a video of the folder. A video plays without sound. */
export function MediaPeek({ path }: { path: string }) {
  const reduce = useReducedMotion()
  const [src, setSrc] = useState<string>()
  const [failed, setFailed] = useState(false)
  const fail = () => setFailed(true)
  useEffect(() => void window.meicode.fs.mediaUrl(path).then(setSrc, fail), [path])
  if (failed) return <p className="empty centered">No preview for this file.</p>
  if (!src) return null
  return mediaType(path)!.startsWith('video/') ? (
    <video src={src} muted loop playsInline autoPlay={!reduce} onError={fail} className="size-full object-contain" />
  ) : (
    <img src={src} alt="" onError={fail} className="checkers size-full object-contain" />
  )
}
