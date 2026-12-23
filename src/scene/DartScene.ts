import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { R, SECTORS, type Hit, type Point } from '../game/board'
import type { Dart } from '../game/match'
import { createDart } from './dart'
import {
  boardFace,
  drawSlate,
  FACE_HALF,
  makeCanvas,
  numberRing,
  plaster,
  plasterBump,
  shopSign,
  sisalBump,
  toTexture,
  wood,
  type BoardPaint,
  type SlatePlayer,
} from './textures'

/** 1 scene unit = 100 mm */
const MM = 0.01
const CAB_W = 5.4
const CAB_H = 5.2
const CAB_D = 0.72
const DOOR_T = 0.16
const FACE_Z = 0.46
const FOV = 26
/** Doors open wide enough to read, but stay slightly angled so the hinge catches light. */
const OPEN = THREE.MathUtils.degToRad(171)
/** Window shape from which both doors fit beside the board. */
export const WIDE_ASPECT = 1.5

interface Tween {
  start: number
  duration: number
  step: (k: number) => void
  done?: () => void
}

const easeInOut = (k: number) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2)

export class DartScene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60)
  private raycaster = new THREE.Raycaster()
  private facePlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -FACE_Z)
  private board = new THREE.Group()
  private faceMaterial!: THREE.MeshStandardMaterial
  private paint: BoardPaint = 'classic'
  private doors: THREE.Group[] = []
  private slates: { canvas: HTMLCanvasElement; texture: THREE.CanvasTexture }[] = []
  private darts = new Map<number, THREE.Group>()
  private tweens: Tween[] = []
  private open = 0
  private frame = 0
  private observer: ResizeObserver
  private textureSize: number
  /** Called after every resize */
  onLayout: (() => void) | null = null
  private reduced = matchMedia('(prefers-reduced-motion: reduce)')

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.toneMapping = THREE.NeutralToneMapping
    this.renderer.toneMappingExposure = 1.05
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.textureSize = Math.min(2048, this.renderer.capabilities.maxTextureSize)

    const pmrem = new THREE.PMREMGenerator(this.renderer)
    const room = new RoomEnvironment()
    this.scene.environment = pmrem.fromScene(room, 0.04).texture
    this.scene.environmentIntensity = 0.32
    room.dispose()
    pmrem.dispose()

    this.addLights()
    this.addWall()
    this.addCabinet()
    this.addBoard()

    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas)
    this.resize()
  }

  dispose() {
    this.observer.disconnect()
    cancelAnimationFrame(this.frame)
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      for (const m of [o.material].flat() as THREE.MeshStandardMaterial[]) {
        m.map?.dispose()
        m.bumpMap?.dispose()
        m.dispose()
      }
      o.geometry.dispose()
    })
    this.scene.environment?.dispose()
    this.renderer.dispose()
  }

  // ——— Public API ———————————————————————————————————————————————

  setOpen(open: boolean) {
    const from = this.open
    const to = open ? 1 : 0
    if (from === to) return
    this.tween(1300, (k) => {
      this.open = from + (to - from) * easeInOut(k)
      this.doors[0].rotation.y = -OPEN * this.open
      this.doors[1].rotation.y = OPEN * this.open
    })
  }

  setPaint(paint: BoardPaint) {
    if (paint === this.paint) return
    this.paint = paint
    this.faceMaterial.map?.dispose()
    this.faceMaterial.map = boardFace(paint, this.textureSize)
    this.invalidate()
  }

  setPlayers(players: SlatePlayer[]) {
    // Arabic reads right to left, so the first player gets the right-hand door.
    const right = players.filter((_, i) => i % 2 === 0)
    const left = players.filter((_, i) => i % 2 === 1)
    ;[left, right].forEach((group, i) => {
      drawSlate(this.slates[i].canvas, group, i * 10 + 1)
      this.slates[i].texture.needsUpdate = true
    })
    this.invalidate()
  }

  /** Makes the darts on the board match the list, throwing in new ones and dropping removed ones. */
  syncDarts(darts: Dart[], color: string, fast: boolean, onHit: (dart: Dart) => void) {
    const wanted = new Set(darts.map((d) => d.id))
    for (const [id, dart] of this.darts) if (!wanted.has(id)) this.dropDart(id, dart)
    for (const d of darts) if (!this.darts.has(d.id)) this.throwDart(d, color, fast, onHit)
  }

  screenToBoard(clientX: number, clientY: number): Point | null {
    const rect = this.canvas.getBoundingClientRect()
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((clientY - rect.top) / rect.height) * 2,
    )
    this.raycaster.setFromCamera(ndc, this.camera)
    const hit = this.raycaster.ray.intersectPlane(this.facePlane, new THREE.Vector3())
    return hit && { x: hit.x / MM, y: hit.y / MM }
  }

  boardToScreen(p: Point): Point {
    const v = new THREE.Vector3(p.x * MM, p.y * MM, FACE_Z).project(this.camera)
    const rect = this.canvas.getBoundingClientRect()
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height }
  }

  /**
   * Where the empty bottom strip of each open door lands on screen, so controls can sit on it.
   * Null when the doors are out of view.
   */
  trays(): Record<'left' | 'right', { left: number; top: number; width: number; height: number }> | null {
    if (this.camera.aspect < WIDE_ASPECT) return null
    const { width, height } = this.canvas.getBoundingClientRect()
    const toPx = (x: number, y: number) => {
      const v = new THREE.Vector3(x, y, CAB_D).project(this.camera)
      return { x: ((v.x + 1) / 2) * width, y: ((1 - v.y) / 2) * height }
    }
    const strip = (x0: number, x1: number) => {
      const a = toPx(x0, -CAB_H / 2 + 1.2)
      const b = toPx(x1, -CAB_H / 2 + 0.26)
      return { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y }
    }
    const near = CAB_W / 2 + 0.24
    const far = CAB_W - 0.26
    return { left: strip(-far, -near), right: strip(near, far) }
  }

  /** Lights up the bed that was hit. */
  flash(hit: Hit) {
    if (hit.ring === 'miss') return
    const [inner, outer] = {
      bull: [0, R.bull],
      outerBull: [R.bull, R.outerBull],
      treble: [R.trebleIn, R.trebleOut],
      double: [R.doubleIn, R.doubleOut],
      single: [R.outerBull, R.doubleIn],
    }[hit.ring]
    const wedge = Math.PI / 10
    const index = SECTORS.indexOf(hit.sector as (typeof SECTORS)[number])
    const geometry =
      index < 0
        ? new THREE.RingGeometry(inner * MM, outer * MM, 48)
        : new THREE.RingGeometry(inner * MM, outer * MM, 16, 1, Math.PI / 2 - index * wedge - wedge / 2, wedge)
    const material = new THREE.MeshBasicMaterial({
      color: '#ffd67a',
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.z = FACE_Z + 0.012
    this.scene.add(mesh)
    this.tween(
      900,
      (k) => (material.opacity = 0.6 * (1 - k) * (0.65 + 0.35 * Math.cos(k * 18))),
      () => {
        this.scene.remove(mesh)
        geometry.dispose()
        material.dispose()
      },
    )
  }

  // ——— Darts ————————————————————————————————————————————————————

  private throwDart(d: Dart, color: string, fast: boolean, onHit: (dart: Dart) => void) {
    const dart = createDart(color)
    this.darts.set(d.id, dart)
    this.scene.add(dart)
    // Darts that miss the board stick in the cabinet back or the wall.
    const onBoard = Math.hypot(d.point.x, d.point.y) < R.board
    const target = new THREE.Vector3(d.point.x * MM, d.point.y * MM, onBoard ? FACE_Z : 0.06)
    const vary = (n: number) => Math.sin(d.id * 12.9898 + n * 78.233)
    const rest = new THREE.Euler(-0.26 + vary(1) * 0.07, vary(2) * 0.11, vary(3) * 0.5)
    const start = new THREE.Vector3(target.x * 0.35, target.y * 0.35 - 1.3, this.camera.position.z - 2.5)
    this.tween(
      // With a real object the hit has already happened, so the dart must appear at once.
      fast ? 60 : 300,
      (k) => {
        dart.position.lerpVectors(start, target, k)
        dart.position.y += Math.sin(k * Math.PI) * 0.75
        dart.rotation.set(rest.x * k + 0.12 * (1 - k), rest.y * k, rest.z + (1 - k) * 5)
      },
      () => {
        onHit(d)
        this.tween(520, (k) => {
          const ring = Math.exp(-k * 5) * Math.sin(k * 42)
          dart.rotation.x = rest.x + ring * 0.09
          dart.rotation.y = rest.y + ring * 0.03
          this.board.position.z = -Math.exp(-k * 9) * Math.sin(k * 30) * 0.02
        })
      },
    )
  }

  private dropDart(id: number, dart: THREE.Group) {
    this.darts.delete(id)
    const from = dart.position.clone()
    const tilt = dart.rotation.x
    this.tween(
      480,
      (k) => {
        dart.position.set(from.x, from.y - k * k * 6.5, from.z + Math.min(1, k * 3) * 0.9)
        dart.rotation.x = tilt + k * 1.5
      },
      () => this.scene.remove(dart),
    )
  }

  // ——— Building the room ————————————————————————————————————————

  private addLights() {
    const key = new THREE.SpotLight('#ffe2b4', 560, 0, 0.42, 0.75, 2)
    key.position.set(-2.6, 7.2, 11)
    key.target.position.set(0, -0.2, 0)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    key.shadow.radius = 5
    key.shadow.bias = -0.0004
    key.shadow.normalBias = 0.015
    key.shadow.camera.near = 5
    key.shadow.camera.far = 24
    const fill = new THREE.DirectionalLight('#a8d3cf', 0.55)
    fill.position.set(7, -1, 9)
    this.scene.add(key, key.target, fill)
  }

  private addWall() {
    const map = plaster()
    const bump = plasterBump()
    for (const t of [map, bump]) {
      t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping
      t.repeat.set(3, 2)
    }
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(26, 17),
      new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 2.2, roughness: 0.62 }),
    )
    wall.receiveShadow = true
    this.scene.add(wall)
  }

  private addCabinet() {
    const grain = wood(512, 1024, [128, 74, 40], 3)
    const rail = wood(512, 512, [112, 62, 33], 8)
    // Grain runs along the length of the rails.
    rail.center.set(0.5, 0.5)
    rail.rotation = Math.PI / 2
    rail.wrapS = rail.wrapT = THREE.RepeatWrapping
    const walnut = new THREE.MeshPhysicalMaterial({ map: grain, roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.4 })
    const walnutRail = new THREE.MeshPhysicalMaterial({ map: rail, roughness: 0.46, clearcoat: 0.4, clearcoatRoughness: 0.35 })
    const brass = new THREE.MeshStandardMaterial({ color: '#c8963e', metalness: 1, roughness: 0.32 })

    const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, parent: THREE.Object3D) => {
      const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(0.035, d / 3)), m)
      mesh.position.set(x, y, z)
      mesh.castShadow = mesh.receiveShadow = true
      parent.add(mesh)
      return mesh
    }

    const back = new THREE.Mesh(new THREE.PlaneGeometry(CAB_W - 0.1, CAB_H - 0.1), walnut.clone())
    ;(back.material as THREE.MeshPhysicalMaterial).color.set('#8d8078')
    back.position.z = 0.03
    back.receiveShadow = true
    this.scene.add(back)

    const t = 0.13
    const depth = CAB_D - DOOR_T / 2
    box(t, CAB_H, depth, -CAB_W / 2 + t / 2, 0, depth / 2, walnut, this.scene)
    box(t, CAB_H, depth, CAB_W / 2 - t / 2, 0, depth / 2, walnut, this.scene)
    box(CAB_W, t, depth, 0, CAB_H / 2 - t / 2, depth / 2, walnutRail, this.scene)
    box(CAB_W, t, depth, 0, -CAB_H / 2 + t / 2, depth / 2, walnutRail, this.scene)

    const sign = shopSign(2048, Math.round((2048 * (CAB_H - 0.4)) / (CAB_W - 0.4)))
    const doorW = CAB_W / 2 - 0.006
    const innerW = doorW - 0.4
    const innerH = CAB_H - 0.4
    for (const side of [-1, 1]) {
      // Pivot on the outer front edge; the door extends towards the middle when closed.
      const door = new THREE.Group()
      door.position.set((side * CAB_W) / 2, 0, CAB_D)
      const cx = (-side * doorW) / 2
      const stile = 0.2
      box(stile, CAB_H, DOOR_T, -side * (stile / 2), 0, 0, walnut, door)
      box(stile, CAB_H, DOOR_T, -side * (doorW - stile / 2), 0, 0, walnut, door)
      box(innerW + 0.02, stile, DOOR_T, cx, CAB_H / 2 - stile / 2, 0, walnutRail, door)
      box(innerW + 0.02, stile, DOOR_T, cx, -CAB_H / 2 + stile / 2, 0, walnutRail, door)

      // The sign is one board sawn down the middle, laid over the stiles so the lettering stays whole.
      const signW = doorW - stile
      const map = sign.clone()
      map.repeat.set(0.5, 1)
      map.offset.set(side < 0 ? 0 : 0.5, 0)
      const front = new THREE.Mesh(
        new THREE.BoxGeometry(signW, innerH, 0.03),
        new THREE.MeshPhysicalMaterial({ map, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.3 }),
      )
      front.position.set(-side * (stile + signW / 2), 0, DOOR_T / 2 + 0.01)
      front.castShadow = front.receiveShadow = true

      const { canvas } = makeCanvas(896, Math.round((896 * innerH) / innerW))
      drawSlate(canvas, [], side + 5)
      const texture = toTexture(canvas)
      const slate = new THREE.Mesh(
        new THREE.PlaneGeometry(innerW, innerH),
        new THREE.MeshStandardMaterial({ map: texture, roughness: 0.92 }),
      )
      slate.position.set(cx, 0, -0.045)
      slate.rotation.y = Math.PI
      slate.receiveShadow = true
      this.slates.push({ canvas, texture })
      door.add(front, slate)

      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.075, 24, 16), brass)
      knob.position.set(-side * (doorW - 0.1), -0.42, DOOR_T / 2 + 0.08)
      knob.castShadow = true
      door.add(knob)
      for (const y of [-1.75, 1.75]) {
        const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.42, 16), brass)
        hinge.position.set(side * 0.01, y, 0.02)
        door.add(hinge)
      }
      this.doors.push(door)
      this.scene.add(door)
    }
  }

  private addBoard() {
    const outer = R.board * MM
    const face = FACE_HALF * MM
    const bump = sisalBump()
    const surround = new THREE.Mesh(
      new THREE.LatheGeometry(
        [
          new THREE.Vector2(outer - 0.02, 0),
          new THREE.Vector2(outer, 0.05),
          new THREE.Vector2(outer, FACE_Z - 0.06),
          new THREE.Vector2(outer - 0.015, FACE_Z - 0.02),
          new THREE.Vector2(outer - 0.05, FACE_Z - 0.004),
          new THREE.Vector2(face - 0.03, FACE_Z - 0.004),
        ],
        128,
      ).rotateX(Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: '#141412', roughness: 0.78 }),
    )
    // Lathe winds the other way once rotated to face the camera.
    ;(surround.material as THREE.Material).side = THREE.DoubleSide
    surround.castShadow = surround.receiveShadow = true

    this.faceMaterial = new THREE.MeshStandardMaterial({
      map: boardFace(this.paint, this.textureSize),
      bumpMap: bump,
      bumpScale: 1.2,
      roughness: 0.88,
    })
    const circle = new THREE.CircleGeometry(face, 128)
    const sisal = new THREE.Mesh(circle, this.faceMaterial)
    sisal.position.z = FACE_Z
    sisal.receiveShadow = true

    const numbers = new THREE.Mesh(
      new THREE.PlaneGeometry(outer * 2, outer * 2),
      new THREE.MeshStandardMaterial({ map: numberRing(this.textureSize), transparent: true, metalness: 0.4, roughness: 0.35 }),
    )
    numbers.position.z = FACE_Z + 0.02
    numbers.receiveShadow = true

    this.board.add(surround, sisal, numbers, this.buildSpider())
    this.scene.add(this.board)
  }

  /** Real wire geometry, so it catches the light and throws its own shadow. */
  private buildSpider() {
    const spider = new THREE.Group()
    const steel = new THREE.MeshStandardMaterial({ color: '#d9dcde', metalness: 1, roughness: 0.28 })
    const wire = 0.0075
    for (const r of [R.bull, R.outerBull, R.trebleIn, R.trebleOut, R.doubleIn, R.doubleOut]) {
      spider.add(new THREE.Mesh(new THREE.TorusGeometry(r * MM, wire, 8, 160), steel))
    }
    const length = (R.doubleOut + 5 - R.outerBull) * MM
    const spoke = new THREE.CylinderGeometry(wire, wire, length, 6)
    const spokes = new THREE.InstancedMesh(spoke, steel, 20)
    const m = new THREE.Object3D()
    for (let i = 0; i < 20; i++) {
      const a = ((i + 0.5) / 20) * Math.PI * 2
      const mid = R.outerBull * MM + length / 2
      m.position.set(Math.sin(a) * mid, Math.cos(a) * mid, 0)
      m.rotation.z = -a
      m.updateMatrix()
      spokes.setMatrixAt(i, m.matrix)
    }
    spider.add(spokes)
    spider.traverse((o) => (o.castShadow = true))
    spider.position.z = FACE_Z + 0.008
    return spider
  }

  // ——— Loop —————————————————————————————————————————————————————

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    const [viewW, viewH] = w / h >= WIDE_ASPECT ? [11.3, 5.75] : [CAB_W + 0.3, CAB_H + 0.5]
    const half = Math.tan(THREE.MathUtils.degToRad(FOV / 2))
    this.camera.position.z = CAB_D + Math.max(viewH / 2 / half, viewW / 2 / half / this.camera.aspect)
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld()
    this.renderNow()
    this.onLayout?.()
  }

  private tween(duration: number, step: (k: number) => void, done?: () => void) {
    this.tweens.push({ start: performance.now(), duration: this.reduced.matches ? 1 : duration, step, done })
    this.invalidate()
  }

  /** Renders only when something moves, leaving the machine free for the camera. */
  private invalidate() {
    if (!this.frame) this.frame = requestAnimationFrame(this.tick)
  }

  private tick = (now: number) => {
    this.frame = 0
    const running = this.tweens
    this.tweens = []
    const alive = running.filter((t) => {
      const k = Math.min(1, Math.max(0, (now - t.start) / t.duration))
      t.step(k)
      if (k === 1) t.done?.()
      return k < 1
    })
    this.tweens.unshift(...alive)
    this.renderNow()
    if (this.tweens.length) this.invalidate()
  }

  private renderNow() {
    this.renderer.render(this.scene, this.camera)
  }
}
