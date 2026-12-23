import * as THREE from 'three'

const V = (r: number, z: number) => new THREE.Vector2(r, z)

/** Lathe spins around Y; the dart lies along +Z with its tip at the origin. */
function turned(points: THREE.Vector2[], segments = 24) {
  return new THREE.LatheGeometry(points, segments).rotateX(Math.PI / 2)
}

const point = turned([V(0, -0.06), V(0.011, 0.02), V(0.014, 0.24)], 12)
const barrel = turned(
  (() => {
    const p = [V(0, 0.22), V(0.02, 0.22), V(0.042, 0.27)]
    // Turned grip rings
    for (let i = 0; i < 13; i++) {
      const z = 0.29 + i * 0.026
      p.push(V(0.05, z), V(0.05, z + 0.015), V(0.041, z + 0.018), V(0.041, z + 0.024))
    }
    p.push(V(0.048, 0.64), V(0.028, 0.68), V(0, 0.68))
    return p
  })(),
)
const shaft = turned([V(0, 0.67), V(0.025, 0.67), V(0.017, 0.74), V(0.017, 1.02), V(0.022, 1.06), V(0.012, 1.3), V(0, 1.3)], 16)

const flight = (() => {
  const s = new THREE.Shape()
  s.moveTo(0, 0.98)
  s.lineTo(0.035, 1.0)
  s.quadraticCurveTo(0.2, 1.1, 0.215, 1.2)
  s.lineTo(0.215, 1.32)
  s.quadraticCurveTo(0.2, 1.39, 0.13, 1.4)
  s.lineTo(0, 1.37)
  const g = new THREE.ShapeGeometry(s, 8)
  // UVs across the blade for the stripe texture.
  const pos = g.attributes.position
  const uv = new Float32Array(pos.count * 2)
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = pos.getX(i) / 0.22
    uv[i * 2 + 1] = (pos.getY(i) - 0.98) / 0.42
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  return g.rotateX(Math.PI / 2).scale(1, -1, 1)
})()

const steel = new THREE.MeshStandardMaterial({ color: '#c9ccd0', metalness: 1, roughness: 0.24 })
const brass = new THREE.MeshStandardMaterial({ color: '#d2a04a', metalness: 1, roughness: 0.3 })
const shaftMaterial = new THREE.MeshStandardMaterial({ color: '#17191a', metalness: 0.2, roughness: 0.4 })
const flightMaterials = new Map<string, THREE.Material>()

function flightMaterial(color: string) {
  let m = flightMaterials.get(color)
  if (!m) {
    const c = document.createElement('canvas')
    c.width = c.height = 128
    const ctx = c.getContext('2d')!
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 128, 128)
    ctx.fillStyle = '#f6edd8'
    ctx.fillRect(98, 0, 9, 128)
    ctx.fillStyle = 'rgb(0 0 0 / .28)'
    ctx.fillRect(0, 0, 12, 128)
    const map = new THREE.CanvasTexture(c)
    map.colorSpace = THREE.SRGBColorSpace
    m = new THREE.MeshStandardMaterial({ map, side: THREE.DoubleSide, roughness: 0.5 })
    flightMaterials.set(color, m)
  }
  return m
}

export function createDart(color: string) {
  const dart = new THREE.Group()
  dart.add(new THREE.Mesh(point, steel), new THREE.Mesh(barrel, brass), new THREE.Mesh(shaft, shaftMaterial))
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.Mesh(flight, flightMaterial(color))
    blade.rotation.z = Math.PI / 4 + (i * Math.PI) / 2
    dart.add(blade)
  }
  dart.traverse((o) => (o.castShadow = true))
  return dart
}
