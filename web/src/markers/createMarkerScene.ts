import {
  BufferAttribute,
  BufferGeometry,
  Color,
  GridHelper,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  Scene,
  SphereGeometry,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Material } from 'three'
import type { MarkerData } from './loadMarkers'

const MM_TO_M = 0.001
const BACKGROUND = new Color('#0d1117')

/** The tracker's wholebody groupings the viewer can toggle independently. */
export type MarkerCategory = 'body' | 'face' | 'hands'

export const MARKER_CATEGORIES: readonly MarkerCategory[] = ['body', 'face', 'hands']

const CATEGORY_INDEX: Record<MarkerCategory, number> = { body: 0, face: 1, hands: 2 }

export interface CategoryVisibility {
  body: boolean
  face: boolean
  hands: boolean
}

/**
 * Classify a tracker keypoint by name. FreeMoCap prefixes wholebody markers with their group
 * (`body_nose`, `left_hand_0004`, `face_0123`), and the RTMW wholebody schema uses the same
 * `face_` / `left_hand_` / `right_hand_` prefixes for the non-body points, so matching on the
 * substring is robust across detectors and captures.
 */
export function markerCategoryOf(name: string): MarkerCategory {
  const lower = name.toLowerCase()
  if (lower.includes('face')) return 'face'
  if (lower.includes('hand')) return 'hands'
  return 'body'
}

/** Points/LineSegments may hold a single material or an array; dispose whichever is present. */
function disposeMaterial(material: Material | Material[]): void {
  if (Array.isArray(material)) {
    for (const entry of material) entry.dispose()
    return
  }
  material.dispose()
}

export interface MarkerLayer {
  data: MarkerData
  /** Marker point color. */
  markerColor: string
  /** Bone (connection) color. */
  boneColor: string
  /** Center-of-mass sphere color; ignored when the variant carries no center of mass. */
  centerOfMassColor: string
}

export interface MarkerScene {
  updateFrame: (frame: number) => void
  /** Toggle marker/bone visibility per wholebody group; applies to every layer at once. */
  setCategoryVisibility: (visible: CategoryVisibility) => void
  dispose: () => void
}

interface LayerObjects {
  data: MarkerData
  markerCount: number
  boneCount: number
  /** CATEGORY_INDEX value per marker, derived from its name. */
  markerCategory: Uint8Array
  markerPositions: Float32Array
  markerColors: Float32Array
  markerVisible: Uint8Array
  markerGeometry: BufferGeometry
  markerPoints: Points
  bonePositions: Float32Array
  boneColors: Float32Array
  boneGeometry: BufferGeometry
  bones: LineSegments
  /** frameCount * 3 mm track, or null when the variant has no center of mass. */
  centerOfMass: Float32Array | null
  comSphere: Mesh | null
  markerColor: Color
  boneColor: Color
}

/**
 * Draw one frame of reconstructed markers, for one or more datasets (comparison mode).
 *
 * FreeMoCap stores millimetres in the blender basis (x right, y forward, z up). Three.js is Y-up, so
 * `(x, z, -y)` is the correct conversion: it keeps the handedness instead of mirroring the subject.
 *
 * Absent markers are not skipped, because that would reshuffle the buffers every frame. They are
 * drawn in the background colour, which hides them without touching the index layout.
 */
export function createMarkerScene(container: HTMLElement, layers: MarkerLayer[]): MarkerScene {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))

  const scene = new Scene()
  const camera = new PerspectiveCamera(50, 1, 0.02, 500)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = false
  controls.minDistance = 0.4
  controls.maxDistance = 60
  controls.maxPolarAngle = Math.PI * 0.52

  // One unit-radius sphere shared by every layer; the per-layer scale sets the drawn size once the
  // scene bounds are known.
  const comGeometry = new SphereGeometry(1, 24, 16)

  // Category toggles are global to the scene, so comparison mode hides the same group in both
  // datasets instead of leaving them out of sync.
  const categoryVisible = new Uint8Array(MARKER_CATEGORIES.length).fill(1)
  let currentFrame = 0

  const objects: LayerObjects[] = layers.map((layer) => {
    const markerCount = layer.data.names.length
    const boneCount = layer.data.connections.length

    const markerCategory = new Uint8Array(markerCount)
    for (let index = 0; index < markerCount; index += 1) {
      markerCategory[index] = CATEGORY_INDEX[markerCategoryOf(layer.data.names[index])]
    }

    const markerPositions = new Float32Array(markerCount * 3)
    const markerColors = new Float32Array(markerCount * 3)
    const markerGeometry = new BufferGeometry()
    markerGeometry.setAttribute('position', new BufferAttribute(markerPositions, 3))
    markerGeometry.setAttribute('color', new BufferAttribute(markerColors, 3))
    const markerPoints = new Points(
      markerGeometry,
      new PointsMaterial({ size: 0.025, sizeAttenuation: true, vertexColors: true }),
    )

    const bonePositions = new Float32Array(boneCount * 6)
    const boneColors = new Float32Array(boneCount * 6)
    const boneGeometry = new BufferGeometry()
    boneGeometry.setAttribute('position', new BufferAttribute(bonePositions, 3))
    boneGeometry.setAttribute('color', new BufferAttribute(boneColors, 3))
    const bones = new LineSegments(
      boneGeometry,
      new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95 }),
    )

    // Positions are rewritten every frame, so a cached bounding sphere would be stale and would cull
    // the whole object as soon as the camera moves.
    markerPoints.frustumCulled = false
    bones.frustumCulled = false
    scene.add(markerPoints, bones)

    // The center of mass is a single tracked point, so it is a mesh rather than a vertex buffer.
    // It is transparent and does not write depth, so the skeleton stays readable through it.
    const centerOfMass = layer.data.centerOfMass
    const comSphere = centerOfMass
      ? new Mesh(
          comGeometry,
          new MeshBasicMaterial({
            color: new Color(layer.centerOfMassColor),
            transparent: true,
            opacity: 0.35,
            depthWrite: false,
          }),
        )
      : null
    if (comSphere) {
      comSphere.frustumCulled = false
      comSphere.visible = false
      scene.add(comSphere)
    }

    return {
      data: layer.data,
      markerCount,
      boneCount,
      markerCategory,
      markerPositions,
      markerColors,
      markerVisible: new Uint8Array(markerCount),
      markerGeometry,
      markerPoints,
      bonePositions,
      boneColors,
      boneGeometry,
      bones,
      centerOfMass,
      comSphere,
      markerColor: new Color(layer.markerColor),
      boneColor: new Color(layer.boneColor),
    }
  })

  const bounds = computeBounds()

  // Sized against the subject rather than a constant, so the sphere reads the same on a standing
  // capture and on one that fills the whole calibrated volume.
  const comRadius = Math.max(bounds.radius * 0.048, 0.016)
  for (const object of objects) {
    object.comSphere?.scale.setScalar(comRadius)
  }

  const grid = new GridHelper(Math.max(bounds.radius * 2.5, 2.5), 20, 0x39424e, 0x252c35)
  // The calibrated world puts the floor at z = 0, which is y = 0 after the basis conversion. Using
  // the observed minimum instead drops the grid to the lowest marker anywhere in the capture, which
  // makes a standing subject look like it is floating.
  grid.position.set(bounds.center[0], 0, bounds.center[2])
  scene.add(grid)

  controls.target.set(bounds.center[0], bounds.center[1], bounds.center[2])
  const distance = Math.max(bounds.radius * 2.9, 1.8)
  // The subject faces -z after the basis conversion, so the camera belongs on that side to open on
  // the front of the body instead of its back.
  camera.position.set(
    bounds.center[0],
    bounds.center[1] + bounds.radius * 0.25,
    bounds.center[2] - distance,
  )
  camera.lookAt(bounds.center[0], bounds.center[1], bounds.center[2])
  camera.near = Math.max(distance / 100, 0.01)
  camera.far = distance * 20
  camera.updateProjectionMatrix()
  controls.update()

  function computeBounds() {
    const xs: number[] = []
    const ys: number[] = []
    const zs: number[] = []
    for (const object of objects) {
      const { data, markerCount } = object
      const step = Math.max(1, Math.floor(data.frameCount / 24))
      for (let frame = 0; frame < data.frameCount; frame += step) {
        const base = frame * markerCount * 3
        for (let marker = 0; marker < markerCount; marker += 1) {
          const x = data.positions[base + marker * 3]
          const y = data.positions[base + marker * 3 + 1]
          const z = data.positions[base + marker * 3 + 2]
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue
          xs.push(x * MM_TO_M)
          ys.push(z * MM_TO_M)
          zs.push(-y * MM_TO_M)
        }
      }
    }
    if (xs.length === 0) {
      return { center: [0, 1, 0] as [number, number, number], radius: 1 }
    }

    // Trim the extremes instead of using min/max. A single marker blown up by triangulation (they
    // reach hundreds of metres) would otherwise stretch the box enough that the subject renders as
    // a speck far from the grid. tools/build_variants.py drops those points, but bundles built
    // before that filter — or a future one that slips through — still frame sanely this way.
    function span(values: number[]): { low: number; high: number } {
      const sorted = [...values].sort((a, b) => a - b)
      const low = sorted[Math.floor((sorted.length - 1) * 0.01)]
      const high = sorted[Math.min(sorted.length - 1, Math.ceil((sorted.length - 1) * 0.99))]
      return { low, high }
    }

    const x = span(xs)
    const y = span(ys)
    const z = span(zs)
    const center: [number, number, number] = [
      (x.low + x.high) / 2,
      (y.low + y.high) / 2,
      (z.low + z.high) / 2,
    ]
    const extent = Math.max(x.high - x.low, y.high - y.low, z.high - z.low)
    return { center, radius: Math.max(extent / 2, 0.25) }
  }

  function render() {
    renderer.render(scene, camera)
  }

  function updateFrame(frame: number) {
    currentFrame = frame
    for (const object of objects) {
      const { data, markerCount, boneCount, markerCategory } = object
      const { markerPositions, markerColors, markerVisible, bonePositions, boneColors } = object
      const clamped = Math.min(Math.max(Math.round(frame), 0), data.frameCount - 1)
      const base = clamped * markerCount * 3

      for (let marker = 0; marker < markerCount; marker += 1) {
        const offset = marker * 3
        const x = data.positions[base + offset]
        const y = data.positions[base + offset + 1]
        const z = data.positions[base + offset + 2]
        const present = Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)
        // Hidden categories are drawn in the background colour (and excluded from bones) rather
        // than removed, so the buffer layout never changes between frames.
        const shown = present && categoryVisible[markerCategory[marker]] === 1
        markerVisible[marker] = shown ? 1 : 0
        if (shown) {
          markerPositions[offset] = x * MM_TO_M
          markerPositions[offset + 1] = z * MM_TO_M
          markerPositions[offset + 2] = -y * MM_TO_M
        } else {
          markerPositions[offset] = 0
          markerPositions[offset + 1] = 0
          markerPositions[offset + 2] = 0
        }
        const color = shown ? object.markerColor : BACKGROUND
        markerColors[offset] = color.r
        markerColors[offset + 1] = color.g
        markerColors[offset + 2] = color.b
      }

      for (let bone = 0; bone < boneCount; bone += 1) {
        const [from, to] = data.connections[bone]
        const offset = bone * 6
        const visible = markerVisible[from] === 1 && markerVisible[to] === 1
        bonePositions[offset] = markerPositions[from * 3]
        bonePositions[offset + 1] = markerPositions[from * 3 + 1]
        bonePositions[offset + 2] = markerPositions[from * 3 + 2]
        bonePositions[offset + 3] = markerPositions[to * 3]
        bonePositions[offset + 4] = markerPositions[to * 3 + 1]
        bonePositions[offset + 5] = markerPositions[to * 3 + 2]
        const color = visible ? object.boneColor : BACKGROUND
        for (let vertex = 0; vertex < 2; vertex += 1) {
          boneColors[offset + vertex * 3] = color.r
          boneColors[offset + vertex * 3 + 1] = color.g
          boneColors[offset + vertex * 3 + 2] = color.b
        }
      }

      object.markerGeometry.attributes.position.needsUpdate = true
      object.markerGeometry.attributes.color.needsUpdate = true
      object.boneGeometry.attributes.position.needsUpdate = true
      object.boneGeometry.attributes.color.needsUpdate = true

      if (object.comSphere && object.centerOfMass) {
        const offset = clamped * 3
        const x = object.centerOfMass[offset]
        const y = object.centerOfMass[offset + 1]
        const z = object.centerOfMass[offset + 2]
        const present = Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)
        // Center of mass is a body-wide point, so it follows the body toggle.
        object.comSphere.visible = present && categoryVisible[CATEGORY_INDEX.body] === 1
        if (present) {
          object.comSphere.position.set(x * MM_TO_M, z * MM_TO_M, -y * MM_TO_M)
        }
      }
    }
    render()
  }

  function setCategoryVisibility(visible: CategoryVisibility) {
    for (const category of MARKER_CATEGORIES) {
      categoryVisible[CATEGORY_INDEX[category]] = visible[category] ? 1 : 0
    }
    updateFrame(currentFrame)
  }

  function resize() {
    const width = container.clientWidth
    const height = container.clientHeight
    if (!width || !height) return
    // updateStyle must stay on: with a device pixel ratio of 2 the drawing buffer is twice the CSS
    // size, and without the style the canvas would lay out at buffer size and be clipped.
    renderer.setSize(width, height)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    render()
  }

  container.appendChild(renderer.domElement)
  renderer.domElement.style.display = 'block'

  const observer = new ResizeObserver(resize)
  observer.observe(container)
  controls.addEventListener('change', render)
  resize()
  updateFrame(0)

  return {
    updateFrame,
    setCategoryVisibility,
    dispose() {
      observer.disconnect()
      controls.removeEventListener('change', render)
      controls.dispose()
      for (const object of objects) {
        object.markerGeometry.dispose()
        object.boneGeometry.dispose()
        disposeMaterial(object.markerPoints.material)
        disposeMaterial(object.bones.material)
        ;(object.comSphere?.material as MeshBasicMaterial | undefined)?.dispose()
      }
      comGeometry.dispose()
      grid.geometry.dispose()
      ;(grid.material as LineBasicMaterial).dispose()
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}
