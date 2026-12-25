import { detect } from '../../src/vision/detect.js'

// Match the shape that an actual frame supplies to the tracker. The
// observer's action and expected state never enter this object.
export function detectedFrame(data, width = 640, height = 360) {
  return { data, width, height, faces: detect(data, width, height) }
}
