// The only file that touches WebRTC. It is not unit-tested (jsdom has none); the two-app e2e covers it.
import type { Channel } from '../../shared/liveshare'
import type { Peer } from './host'

const init = (d: RTCSessionDescription | null) => ({ type: d?.type, sdp: d?.sdp })

function connect(ice: unknown[], send: (data: unknown) => void, offering: boolean): Peer {
  const pc = new RTCPeerConnection({ iceServers: ice as RTCIceServer[] })
  pc.onicecandidate = (e) => e.candidate && send({ ice: e.candidate.toJSON() })
  const channel = new Promise<Channel>((resolve, reject) => {
    const adopt = (c: RTCDataChannel) => {
      c.onopen = () =>
        resolve({
          send: (text) => c.send(text),
          onMessage: (cb) => void (c.onmessage = (e) => typeof e.data === 'string' && cb(e.data)),
          onClose: (cb) => {
            c.addEventListener('close', cb)
            pc.addEventListener('connectionstatechange', () => ['failed', 'closed', 'disconnected'].includes(pc.connectionState) && cb())
          },
          close: () => (c.close(), pc.close()),
          buffered: () => c.bufferedAmount
        })
    }
    if (offering) adopt(pc.createDataChannel('liveshare'))
    else pc.ondatachannel = (e) => adopt(e.channel)
    pc.addEventListener('connectionstatechange', () => pc.connectionState === 'failed' && reject(new Error('The connection failed.')))
  })
  // One signal at a time, in the order they came.
  let queue: Promise<unknown> = Promise.resolve()
  if (offering) queue = pc.setLocalDescription().then(() => send({ sdp: init(pc.localDescription) }))
  return {
    channel,
    signal: (data) => {
      const m = data as { sdp?: RTCSessionDescriptionInit; ice?: RTCIceCandidateInit }
      queue = queue
        .then(async () => {
          if (m.sdp) {
            await pc.setRemoteDescription(m.sdp)
            if (!offering) {
              await pc.setLocalDescription()
              send({ sdp: init(pc.localDescription) })
            }
          } else if (m.ice) await pc.addIceCandidate(m.ice)
        })
        .catch(() => {})
    },
    close: () => pc.close()
  }
}

/** The guest's side: makes the offer. */
export const dial = (ice: unknown[], send: (data: unknown) => void): Peer => connect(ice, send, true)
/** The host's side: answers the offer that comes in through `signal`. */
export const accept = (ice: unknown[], send: (data: unknown) => void): Peer => connect(ice, send, false)
