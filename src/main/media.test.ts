import { expect, test, vi } from 'vitest'
import { mediaType } from '../shared/media'
import { mediaUrl, parseRange } from './media'

vi.mock('electron', () => ({ protocol: {} }))

test.each([
  [null, null],
  ['bytes=0-', { start: 0, end: 99 }],
  ['bytes=10-19', { start: 10, end: 19 }],
  ['bytes=90-500', { start: 90, end: 99 }],
  ['bytes=-10', { start: 90, end: 99 }],
  ['bytes=-500', { start: 0, end: 99 }],
  ['bytes=100-', 'none'],
  ['bytes=20-10', 'none'],
  ['bytes=-0', 'none'],
  ['bytes=-', null],
  ['bytes=0-1,5-6', null]
])('of 100 bytes, %s is %o', (header, range) => expect(parseRange(header, 100)).toEqual(range))

test('images and videos are known by their name', () => {
  expect(['a.PNG', 'x/b.jpeg', 'c.mp4', 'a.ts', 'png', '.png/x', 'a.constructor'].map(mediaType)).toEqual(['image/png', 'image/jpeg', 'video/mp4', null, null, null, null])
})

test('nothing but media gets an address', async () => {
  await expect(mediaUrl(import.meta.filename)).rejects.toThrow('not an image or a video')
})
