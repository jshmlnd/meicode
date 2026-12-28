import { useEffect, useState } from 'react'
import { ImageViewer } from '@/components/image-viewer'
import { VideoPlayer } from '@/components/video-player'
import { mediaType } from '../../shared/media'
import { errorText } from '../errors'
import { workspaceFs } from '../workspaceFs'
import { baseName } from './actions'

/** An image or a video of the folder. It follows the file on disk. */
export function MediaView({ path }: { path: string }) {
  const [src, setSrc] = useState<string>()
  const [error, setError] = useState<string>()
  const [ratio, setRatio] = useState(16 / 9)

  useEffect(() => {
    let turn = 0
    const load = () => {
      const mine = ++turn
      workspaceFs.mediaUrl(path).then(
        (url) => {
          if (mine !== turn) return
          setSrc(url)
          setError(undefined)
        },
        (e: unknown) => mine === turn && setError(errorText(e))
      )
    }
    load()
    const stop = workspaceFs.onEvent((events) => {
      // An empty path means that anything may have changed.
      if (events.some((e) => e.path === path || e.path === '' || path.startsWith(e.path + '/'))) load()
    })
    return () => {
      turn = -1
      stop()
    }
  }, [path])

  if (error) return <p className="empty centered">Could not open this file. {error}</p>
  if (!src) return null
  const name = baseName(path)
  if (mediaType(path)!.startsWith('video/')) {
    return (
      <div className="media" onLoadedMetadataCapture={({ target }) => {
        const { videoWidth, videoHeight } = target as HTMLVideoElement
        if (videoWidth && videoHeight) setRatio(videoWidth / videoHeight)
      }}>
        <div className="media-video" style={{ width: `min(100cqw, 100cqh * ${ratio})` }}>
          <VideoPlayer key={src} variant="minimal" src={src} title={name} color="var(--primary)" ratio={String(ratio)} radius={12} />
        </div>
      </div>
    )
  }
  return (
    <div className="media" onErrorCapture={() => setError('It is damaged, or not the kind of image its name says.')}>
      <ImageViewer variant="single" radius={0} images={[{ src, alt: name }]} />
    </div>
  )
}
