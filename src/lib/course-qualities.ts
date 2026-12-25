// Only verified, versioned uploads are eligible. Unknown or replaced videos
// use the original until their playback copies are prepared.
export type PlaybackHeight = 540 | 720 | 1080;
const versions: Record<string, PlaybackHeight[]> = {
  "web-design-1-1-bfe26ff6.mp4": [720],
  "web-design-1-2-109d8cea.mp4": [720],
  "web-design-1-3-caaecbcf.mp4": [720],
  "web-design-2-1-9c6a4879.mp4": [540],
  "web-design-2-2-6558bc27.mp4": [540],
  "web-design-2-3-5da88ceb.mp4": [720],
  "web-design-2-4-20408ef5.mp4": [720],
  "web-design-2-5a-b9a9de10.mp4": [720],
  "web-design-2-5b-7dd5c064.mp4": [720],
  "web-design-3-1-8165b93f.mp4": [720],
  "web-design-3-2-be6bc913.mp4": [540, 720],
  "web-design-3-3-19c2c7d4.mp4": [720],
  "web-design-3-4-f25ec805.mp4": [720, 1080],
  "web-design-3-5-b3ac3b81.mp4": [720, 1080],
  "web-design-3-6-c3534abf.mp4": [720, 1080],
  "web-design-3-7-3eead0f1.mp4": [720, 1080],
  "web-design-3-p-7b2d9044.mp4": [720],
  "web-design-4-1-3cbacb71.mp4": [540, 720],
  "web-design-4-2-d9a67444.mp4": [540],
  "web-design-4-3-c861e899.mp4": [720],
  "web-design-4-4-2acb4b15.mp4": [720],
  "web-design-4-5-c16e88a5.mp4": [720, 1080],
  "web-design-5-1-550cbb23.mp4": [720],
  "web-design-5-2-688a5cbd.mp4": [540, 720],
  "web-design-5-3-f423284f.mp4": [540, 720],
  "web-design-6-1-a1fac610.mp4": [720, 1080],
  "web-design-6-2-b5e13acb.mp4": [720, 1080],
  "web-design-6-3-d15a84ca.mp4": [720, 1080],
  "web-design-6-4-5bf70065.mp4": [720, 1080],
  "web-design-7-1-28a8711d.mp4": [720, 1080],
  "web-design-7-2-25c97385.mp4": [720],
  "web-design-7-3-9966725a.mp4": [720],
  "web-design-7-4-810eb92a.mp4": [720],
  "web-design-7-5-8aa7d969.mp4": [720],
  "web-design-8-1-e38a689f.mp4": [720],
  "web-design-8-2-91c82797.mp4": [720],
  "web-design-8-3-5182ed2a.mp4": [720],
  "web-design-8-4-9622b796.mp4": [720],
  "web-design-8-5-b266052c.mp4": [720],
  "web-design-8-6-2765852a.mp4": [720],
};
export function courseQualities(filename?: string | null): PlaybackHeight[] {
  return filename && Object.hasOwn(versions, filename)
    ? versions[filename]
    : [];
}

export const protectedCourseFilenames = Object.keys(versions);
