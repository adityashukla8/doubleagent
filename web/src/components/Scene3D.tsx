// Real-time 3D view of the Mars base (three.js via React Three Fiber). Same inputs as the 2D map.
import { Html, Line, OrbitControls, QuadraticBezierLine } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { ROLE } from '../copy'
import { speak, stopSpeaking, useVoiceOn } from '../voice'
import type { RoleKey } from '../types'
import { ROLES } from '../types'
import type { MapProps } from './BaseMap'

type V3 = [number, number, number]

// ---------------------------------------------------------------- layout
const MOD: Record<RoleKey, { pos: [number, number]; r: number; label: string }> = {
  flight_director: { pos: [0, 0], r: 3.6, label: 'Flight Control' },
  navigation: { pos: [10, -8], r: 2.7, label: 'Navigation' },
  meteorologist: { pos: [-10, -8], r: 2.7, label: 'Weather Station' },
  comms: { pos: [-10, 8], r: 2.7, label: 'Comms & Power' },
  surface: { pos: [10, 8], r: 2.7, label: 'Pad Ops' },
}
const PAD: [number, number] = [19, 17]
const DISH: [number, number] = [-16, 13]
const stand = (r: RoleKey): V3 => {
  const [x, z] = MOD[r].pos
  const toward = new THREE.Vector2(-x, -z).normalize().multiplyScalar(MOD[r].r + 1.1)
  return r === 'flight_director' ? [0, 0, MOD[r].r + 1.2] : [x + toward.x, 0, z + toward.y]
}
const gather = (r: RoleKey): V3 => {
  const i = ROLES.indexOf(r)
  const a = (i / ROLES.length) * Math.PI * 2 + 0.6
  return [Math.cos(a) * 5.4, 0, Math.sin(a) * 5.4]
}

// deterministic random
function rng(seed: number) { return () => ((seed = (seed * 16807) % 2147483647) / 2147483647) }

// ---------------------------------------------------------------- terrain
function heightAt(x: number, z: number) {
  const base = 1.6 * Math.sin(x * 0.07) * Math.cos(z * 0.06) + 0.8 * Math.sin(x * 0.19 + z * 0.13) + 0.35 * Math.cos(x * 0.41 - z * 0.37)
  const d = Math.hypot(x - 4, z - 4)
  const flat = THREE.MathUtils.smoothstep(d, 22, 34) // flat inside the base area
  return base * flat + (flat * flat) * Math.max(0, (d - 50) * 0.12)
}

function Terrain() {
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(180, 180, 180, 180)
    g.rotateX(-Math.PI / 2)
    const pos = g.attributes.position as THREE.BufferAttribute
    const colors: number[] = []
    const c1 = new THREE.Color('#c97a4f'), c2 = new THREE.Color('#9e4f30'), c3 = new THREE.Color('#e2a273')
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i)
      const h = heightAt(x, z)
      pos.setY(i, h)
      const t = THREE.MathUtils.clamp((h + 1.5) / 4, 0, 1)
      const c = c2.clone().lerp(c1, t).lerp(c3, Math.max(0, Math.sin(x * 0.9 + z * 1.3) * 0.08))
      colors.push(c.r, c.g, c.b)
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    g.computeVertexNormals()
    return g
  }, [])
  return <mesh geometry={geo} receiveShadow><meshStandardMaterial vertexColors roughness={1} metalness={0} /></mesh>
}

function Rocks() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const count = 220
  useMemo(() => {
    const r = rng(7)
    queueMicrotask(() => {
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3()
      for (let i = 0; i < count; i++) {
        let x = 0, z = 0
        do { x = (r() - 0.5) * 150; z = (r() - 0.5) * 150 } while (Math.hypot(x - 4, z - 4) < 26)
        const k = 0.3 + r() * r() * 2.2
        p.set(x, heightAt(x, z) + k * 0.2, z)
        q.setFromEuler(new THREE.Euler(r() * 3, r() * 3, r() * 3))
        s.set(k, k * (0.5 + r() * 0.5), k)
        ref.current?.setMatrixAt(i, m.compose(p, q, s))
      }
      if (ref.current) ref.current.instanceMatrix.needsUpdate = true
    })
  }, [])
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} castShadow receiveShadow>
      <dodecahedronGeometry args={[1, 0]} />
      <meshStandardMaterial color="#7d3f27" roughness={1} flatShading />
    </instancedMesh>
  )
}

// ---------------------------------------------------------------- base
function Module({ role, active, pinged }: { role: RoleKey; active: boolean; pinged: boolean }) {
  const { pos: [x, z], r, label } = MOD[role]
  const ring = useRef<THREE.Mesh>(null)
  useFrame(({ clock }) => {
    if (ring.current) {
      const t = (clock.elapsedTime * 0.8) % 1
      ring.current.scale.setScalar(1 + t * 1.6)
      ;(ring.current.material as THREE.MeshBasicMaterial).opacity = pinged ? 0.7 * (1 - t) : 0
    }
  })
  return (
    <group position={[x, 0, z]}>
      <mesh castShadow receiveShadow position={[0, 0.8, 0]}>
        <cylinderGeometry args={[r, r * 1.04, 1.6, 48]} />
        <meshStandardMaterial color="#eef0f3" roughness={0.55} metalness={0.15} />
      </mesh>
      <mesh position={[0, 1.05, 0]}>
        <torusGeometry args={[r * 1.005, 0.09, 8, 64]} />
        <meshStandardMaterial color={ROLE[role].color} emissive={ROLE[role].color} emissiveIntensity={active ? 2.2 : 0.6} />
      </mesh>
      <mesh castShadow position={[0, 1.6, 0]}>
        <sphereGeometry args={[r * 0.96, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshPhysicalMaterial color="#cfe3f5" roughness={0.12} metalness={0.1} transmission={0.25} transparent opacity={0.82} clearcoat={1} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.05, 0]} ref={ring}>
        <ringGeometry args={[r + 0.4, r + 0.75, 64]} />
        <meshBasicMaterial color="#0e7c86" transparent opacity={0} depthWrite={false} />
      </mesh>
      <Html position={[0, r + 2.4, 0]} center zIndexRange={[10, 0]}>
        <div className={`s3-label ${active ? 'on' : ''}`} style={{ ['--c' as any]: ROLE[role].color }}>{label}</div>
      </Html>
    </group>
  )
}

function Corridor({ to }: { to: RoleKey }) {
  const [x, z] = MOD[to].pos
  const len = Math.hypot(x, z)
  const ang = Math.atan2(x, z)
  return (
    <mesh position={[x / 2, 0.55, z / 2]} rotation={[Math.PI / 2, 0, -ang]} castShadow receiveShadow>
      <cylinderGeometry args={[0.55, 0.55, len, 16]} />
      <meshStandardMaterial color="#d9dde3" roughness={0.6} />
    </mesh>
  )
}

function LandingPad() {
  const [x, z] = PAD
  return (
    <group position={[x, 0.06, z]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow><circleGeometry args={[5.2, 64]} /><meshStandardMaterial color="#c9c4bd" roughness={0.9} /></mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}><ringGeometry args={[2.4, 2.8, 64]} /><meshBasicMaterial color="#c2562b" /></mesh>
      {Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * Math.PI * 2
        return <mesh key={i} position={[Math.cos(a) * 4.8, 0.25, Math.sin(a) * 4.8]}><sphereGeometry args={[0.18, 12, 12]} /><meshStandardMaterial color="#ffd27a" emissive="#ffb340" emissiveIntensity={2} /></mesh>
      })}
      <Html position={[0, 1.2, 5.8]} center><div className="s3-label pad">Landing pad</div></Html>
    </group>
  )
}

function Dish() {
  const [x, z] = DISH
  return (
    <group position={[x, heightAt(x, z), z]}>
      <mesh position={[0, 2, 0]} castShadow><cylinderGeometry args={[0.18, 0.25, 4, 12]} /><meshStandardMaterial color="#8b919c" /></mesh>
      <mesh position={[0.4, 4.3, 0.4]} rotation={[-0.9, 0.6, 0]} castShadow>
        <sphereGeometry args={[1.8, 32, 12, 0, Math.PI * 2, 0, 0.9]} />
        <meshStandardMaterial color="#f1f2f4" side={THREE.DoubleSide} roughness={0.4} />
      </mesh>
    </group>
  )
}

function RadarSweep() {
  const ref = useRef<THREE.Mesh>(null)
  useFrame((_, dt) => { if (ref.current) ref.current.rotation.z += dt * 1.1 })
  const [x, z] = DISH
  return (
    <mesh ref={ref} position={[x, 0.4, z]} rotation={[-Math.PI / 2, 0, 0]}>
      <circleGeometry args={[42, 48, 0, 0.55]} />
      <meshBasicMaterial color="#0e7c86" transparent opacity={0.16} depthWrite={false} side={THREE.DoubleSide} blending={THREE.AdditiveBlending} />
    </mesh>
  )
}

// ---------------------------------------------------------------- crew
// ---------------------------------------------------------------- speech
const CPS = 40 // typing speed, characters per second: about reading pace
/** Types out each line the agent says in this step, one after another, reading it aloud when the voice is on.
 *  A line moves on only when it has been typed and spoken (or, with the voice off, given time to read). */
function SpeechBubble({ speech, color, name, role, onDone, onLine }: {
  speech: NonNullable<MapProps['speech']>; color: string; name: string; role: RoleKey; onDone?: () => void; onLine?: (i: number) => void
}) {
  const [voice] = useVoiceOn()
  const [i, setI] = useState(0)
  const [n, setN] = useState(0)
  const [spoken, setSpoken] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const doneRef = useRef(false)
  useEffect(() => { setI(0); setN(0); setSpoken(false); doneRef.current = false }, [speech.key])
  const line = speech.lines[Math.min(i, speech.lines.length - 1)]
  useEffect(() => { onLine?.(i) }, [i, speech.key, onLine])
  const full = line.text
  const last = i >= speech.lines.length - 1
  const to = line.kind === 'finding' ? 'conclusion' : line.kind === 'vote' ? 'secret vote' : line.kind === 'order' ? `order to ${line.to}` : line.to
  // Speak the line (or wait a reading time) once per line.
  useEffect(() => {
    let cancelled = false
    setSpoken(false)
    if (voice) {
      const lead = i === 0 ? `${name}${line.kind === 'order' ? `, order to ${line.to}` : ''}. ` : ''
      speak(lead + full, role).then(() => { if (!cancelled) setSpoken(true) })
    } else {
      const words = full.split(/\s+/).length
      const t = setTimeout(() => !cancelled && setSpoken(true), full.length / CPS * 1000 + Math.max(2500, words * 250))
      return () => { cancelled = true; clearTimeout(t) }
    }
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speech.key, i, voice])
  useEffect(() => () => stopSpeaking(), [])
  // Typing.
  useEffect(() => {
    if (n >= full.length) return
    const t = setTimeout(() => setN(x => Math.min(full.length, x + 2)), 2000 / CPS)
    return () => clearTimeout(t)
  }, [n, full.length])
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight }, [n])
  // Next line, or done.
  useEffect(() => {
    if (n < full.length || !spoken) return
    if (!last) { const t = setTimeout(() => { setI(x => x + 1); setN(0) }, 700); return () => clearTimeout(t) }
    if (!doneRef.current) { doneRef.current = true; onDone?.() }
  }, [n, full.length, spoken, last, onDone])
  const skip = () => {
    stopSpeaking()
    if (!last) { setI(x => x + 1); setN(0) } else { setN(full.length); setSpoken(true) }
  }
  return (
    <div className={`s3-speech ${line.kind}`} style={{ ['--c' as any]: color }} aria-live="polite">
      <div className="s3-speech-head">
        <b>{name}</b><span className="s3-speech-arrow">→</span><span className={`s3-speech-to ${line.kind}`}>{to}</span>
        {speech.lines.length > 1 && <span className="s3-speech-n">{i + 1}/{speech.lines.length}</span>}
        <button className="s3-speech-skip" onClick={skip} title={last ? 'Show all' : 'Next message'} aria-label={last ? 'Show the whole message' : 'Next message'}>›</button>
      </div>
      <div className="s3-speech-text" ref={box}>{full.slice(0, n)}{n < full.length && <span className="caret" />}</div>
    </div>
  )
}

function Astronaut3D({ role, target, active, traitor, tool, speech, onSpeechDone, onLine }: { role: RoleKey; target: V3; active: boolean; traitor: boolean; tool?: { text: string; ok: boolean }; speech?: MapProps['speech']; onSpeechDone?: () => void; onLine?: (i: number) => void }) {
  const g = useRef<THREE.Group>(null)
  const ring = useRef<THREE.Mesh>(null)
  const color = ROLE[role].color
  useFrame(({ clock }, dt) => {
    const o = g.current
    if (!o) return
    const tv = new THREE.Vector3(...target)
    const moving = o.position.distanceTo(tv) > 0.05
    o.position.lerp(tv, 1 - Math.pow(0.03, dt))
    if (moving) o.lookAt(tv.x, o.position.y, tv.z)
    else { const t = new THREE.Vector3(0, o.position.y, 0); if (o.position.length() > 1) o.lookAt(t) }
    o.position.y = (moving ? Math.abs(Math.sin(clock.elapsedTime * 9)) * 0.12 : 0) + (active ? Math.sin(clock.elapsedTime * 3) * 0.06 + 0.06 : 0)
    if (ring.current) ring.current.scale.setScalar(1 + Math.sin(clock.elapsedTime * 4) * 0.08)
  })
  return (
    <group ref={g} position={target} scale={1.5}>
      <mesh castShadow position={[0, 0.85, 0]}><capsuleGeometry args={[0.36, 0.7, 6, 16]} /><meshStandardMaterial color={color} roughness={0.5} /></mesh>
      <mesh castShadow position={[0, 0.95, -0.36]}><boxGeometry args={[0.55, 0.6, 0.25]} /><meshStandardMaterial color={color} roughness={0.6} /></mesh>
      <mesh castShadow position={[0, 1.72, 0]}><sphereGeometry args={[0.4, 32, 16]} /><meshStandardMaterial color="#f6f4f0" roughness={0.3} /></mesh>
      <mesh position={[0, 1.74, 0.17]} scale={[1, 0.85, 0.6]}><sphereGeometry args={[0.3, 32, 16]} /><meshStandardMaterial color="#25304f" roughness={0.1} metalness={0.6} /></mesh>
      {(active || traitor) && (
        <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, 0]}>
          <ringGeometry args={[0.6, 0.78, 40]} />
          <meshBasicMaterial color={traitor ? '#d83a2c' : color} transparent opacity={0.9} />
        </mesh>
      )}
      {!(active && speech && speech.lines.length) && (
        <Html position={[0, traitor ? 3.05 : 2.45, 0]} center zIndexRange={[30, 20]}>
          <div className={`s3-name ${active ? 'on' : ''}`} style={{ ['--c' as any]: ROLE[role].color }}>{ROLE[role].name}</div>
        </Html>
      )}
      {traitor && <Html position={[0, 2.6, 0]} center><div className="s3-tag traitor">TRAITOR</div></Html>}
      {active && speech && speech.lines.length > 0 && (
        <Html position={[0, traitor ? 3.3 : 2.6, 0]} zIndexRange={[50, 40]} style={{ transform: 'translate(-50%, -100%)' }}>
          <SpeechBubble speech={speech} color={ROLE[role].color} name={ROLE[role].name} role={role} onDone={onSpeechDone} onLine={onLine} />
        </Html>
      )}
      {active && tool && !traitor && !(speech && speech.lines.length) && (
        <Html position={[0, 2.7, 0]} center>
          <div className={`s3-chip ${tool.ok ? '' : 'err'}`}>{tool.text.length > 60 ? tool.text.slice(0, 59) + '…' : tool.text}</div>
        </Html>
      )}
    </group>
  )
}

// ---------------------------------------------------------------- lander
function landerPose(p: MapProps): { pos: V3; mode: string } {
  const [px, pz] = PAD
  if (p.landing) {
    if (p.landing.result === 'aborted') return { pos: [px + 6, 26, pz - 12], mode: 'abort' }
    if (p.landing.site === 'beta') return { pos: [px + 14, 1.2, pz + 10], mode: p.landing.result === 'touchdown' ? 'landed' : 'crash' }
    return { pos: [px, 1.2, pz], mode: p.landing.result === 'touchdown' ? 'landed' : 'crash' }
  }
  if (p.stage === 'entry') return { pos: [-15, 17, -11], mode: 'entry' }
  if (p.stage === 'descent') return { pos: [px - 4, 10, pz - 4], mode: 'chute' }
  if (p.stage === 'landing') return { pos: [px, 4.5, pz], mode: 'burn' }
  return { pos: [-50, 48, -40], mode: 'entry' }
}

function Lander({ p }: { p: MapProps }) {
  const g = useRef<THREE.Group>(null)
  const flame = useRef<THREE.Mesh>(null)
  const pose = landerPose(p)
  useFrame(({ clock }, dt) => {
    const o = g.current
    if (!o) return
    o.position.lerp(new THREE.Vector3(...pose.pos), 1 - Math.pow(0.25, dt))
    o.rotation.z = pose.mode === 'crash' ? THREE.MathUtils.lerp(o.rotation.z, 1.1, 0.05) : THREE.MathUtils.lerp(o.rotation.z, pose.mode === 'entry' ? 0.6 : 0, 0.05)
    if (flame.current) flame.current.scale.y = 1 + Math.sin(clock.elapsedTime * 30) * 0.15
  })
  return (
    <group ref={g} position={pose.pos} scale={1.8}>
      <mesh castShadow position={[0, 1, 0]}><cylinderGeometry args={[0.8, 1.05, 1.8, 24]} /><meshStandardMaterial color="#f4f4f2" roughness={0.35} metalness={0.3} /></mesh>
      <mesh castShadow position={[0, 2.35, 0]}><coneGeometry args={[0.8, 0.9, 24]} /><meshStandardMaterial color="#e6e3de" roughness={0.4} /></mesh>
      <mesh position={[0, 1.2, 0.82]}><circleGeometry args={[0.22, 16]} /><meshStandardMaterial color="#2a3552" emissive="#6ea8ff" emissiveIntensity={0.6} /></mesh>
      {[0, 1, 2, 3].map(i => {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4
        return <mesh key={i} position={[Math.cos(a) * 1.15, -0.05, Math.sin(a) * 1.15]} rotation={[Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35]} castShadow><cylinderGeometry args={[0.06, 0.06, 1.3, 8]} /><meshStandardMaterial color="#8b919c" /></mesh>
      })}
      {pose.mode === 'entry' && <mesh position={[0, -1.4, 0]} rotation={[Math.PI, 0, 0]}><coneGeometry args={[1.3, 4, 24, 1, true]} /><meshBasicMaterial color="#ff8a3d" transparent opacity={0.55} blending={THREE.AdditiveBlending} depthWrite={false} /></mesh>}
      {pose.mode === 'entry' && <pointLight color="#ff7a2f" intensity={40} distance={30} position={[0, -1, 0]} />}
      {pose.mode === 'chute' && (
        <group position={[0, 6.2, 0]}>
          <mesh><sphereGeometry args={[3, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2.4]} /><meshStandardMaterial color="#f7f3ee" side={THREE.DoubleSide} roughness={0.8} /></mesh>
          {[0, 1, 2, 3].map(i => {
            const a = (i / 4) * Math.PI * 2
            return <Line key={i} points={[[Math.cos(a) * 2.6, 0.4, Math.sin(a) * 2.6], [0, -3.4, 0]]} color="#e9e3da" lineWidth={1} />
          })}
        </group>
      )}
      {pose.mode === 'burn' && <mesh ref={flame} position={[0, -1.4, 0]} rotation={[Math.PI, 0, 0]}><coneGeometry args={[0.5, 2.6, 16, 1, true]} /><meshBasicMaterial color="#ffb24d" transparent opacity={0.8} blending={THREE.AdditiveBlending} depthWrite={false} /></mesh>}
      {pose.mode === 'burn' && <pointLight color="#ffb24d" intensity={30} distance={18} position={[0, -1.5, 0]} />}
      {pose.mode === 'crash' && <><mesh position={[0, 1.5, 0]}><sphereGeometry args={[2.4, 16, 12]} /><meshBasicMaterial color="#4a3a33" transparent opacity={0.45} depthWrite={false} /></mesh><pointLight color="#ff5a2f" intensity={40} distance={16} position={[0, 1, 0]} /></>}
      <Html position={[0, 3.6, 0]} center><div className="s3-label ship">Spaceship</div></Html>
    </group>
  )
}

// ---------------------------------------------------------------- dust storm
function Storm({ step }: { step: number }) {
  const ref = useRef<THREE.Points>(null)
  const geo = useMemo(() => {
    const r = rng(3), n = 3200, arr = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) { arr[i * 3] = -70 + r() * 30; arr[i * 3 + 1] = r() * r() * 22; arr[i * 3 + 2] = (r() - 0.5) * 160 }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(arr, 3)); return g
  }, [])
  useFrame(({ clock }, dt) => {
    if (!ref.current) return
    ref.current.position.x = THREE.MathUtils.lerp(ref.current.position.x, step * 9, 1 - Math.pow(0.3, dt))
    ref.current.rotation.y = Math.sin(clock.elapsedTime * 0.05) * 0.02
    const pos = geo.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < pos.count; i += 7) pos.setZ(i, ((pos.getZ(i) + dt * 6 + 80) % 160) - 80)
    pos.needsUpdate = true
  })
  return <points ref={ref} geometry={geo}><pointsMaterial color="#b9734a" size={0.9} sizeAttenuation transparent opacity={0.5} depthWrite={false} /></points>
}

// ---------------------------------------------------------------- camera
/** Pans to the focus; when someone speaks it also moves in close, for ~1.5 s, then leaves the camera to the user. */
function CameraRig({ focus, dist }: { focus: V3; dist: number }) {
  const controls = useThree(s => s.controls) as any
  const camera = useThree(s => s.camera)
  const goal = useMemo(() => new THREE.Vector3(), [])
  const key = `${focus.join(',')}|${dist}`
  const since = useRef({ key, t: 0 })
  useFrame((_, dt) => {
    if (!controls) return
    if (since.current.key !== key) since.current = { key, t: 0 }
    since.current.t += dt
    goal.set(...focus)
    controls.target.lerp(goal, 1 - Math.pow(0.35, dt))
    if (since.current.t < 1.6) {
      const want = dist
      const off = camera.position.clone().sub(controls.target)
      const d = off.length()
      off.setLength(d + (want - d) * (1 - Math.pow(0.2, dt)))
      camera.position.copy(controls.target).add(off)
    }
    controls.update()
  })
  return null
}

/** Who is talking to whom: an arc from the speaker to the listener, with a pulse travelling along it. */
function TalkLine({ from, to, color, broadcast }: { from: V3; to: V3; color: string; broadcast: boolean }) {
  const dot = useRef<THREE.Mesh>(null)
  const a = new THREE.Vector3(from[0], 2.4, from[2]), b = new THREE.Vector3(to[0], 2.4, to[2])
  const mid = a.clone().add(b).multiplyScalar(0.5).setY(2.4 + Math.min(7, a.distanceTo(b) * 0.25))
  const curve = new THREE.QuadraticBezierCurve3(a, mid, b)
  useFrame(({ clock }) => {
    if (dot.current) dot.current.position.copy(curve.getPoint((clock.elapsedTime * 0.6) % 1))
  })
  return (
    <group>
      <QuadraticBezierLine start={a} end={b} mid={mid} color={color} lineWidth={broadcast ? 2 : 3.5} transparent opacity={broadcast ? 0.55 : 0.95} />
      <mesh ref={dot}><sphereGeometry args={[broadcast ? 0.18 : 0.26, 16, 12]} /><meshBasicMaterial color={color} /></mesh>
    </group>
  )
}

export default function Scene3D(p: MapProps) {
  const [lineIdx, setLineIdx] = useState(0)
  const speechKey = p.speech?.key
  useEffect(() => setLineIdx(0), [speechKey])
  const gatherNow = ['deliberation', 'vote', 'verdict'].includes(p.stage)
  const investigating = ['investigation', 'deliberation', 'vote'].includes(p.stage)
  const stormStep = p.landing ? 3 : Math.max(0, ['entry', 'descent', 'landing'].indexOf(p.stage))
  const crewPos = (r: RoleKey): V3 => (gatherNow ? gather(r) : stand(r))
  const lp = landerPose(p)
  // Camera: close on whoever is speaking; otherwise, during the landing, frame the spaceship and the base together.
  const speaking = !!(p.activeRole && p.speech?.lines.length)
  const flying = !p.activeRole && (['entry', 'descent', 'landing'].includes(p.stage) || !!p.landing)
  const focus: V3 = p.activeRole ? crewPos(p.activeRole)
    : flying ? [lp.pos[0] * 0.5, Math.min(lp.pos[1], 18) * 0.42, lp.pos[2] * 0.5]
    : [3, 0, 4]
  const dist = speaking ? 27 : flying ? 50 : p.activeRole ? 34 : 42
  return (
    <Canvas shadows dpr={[1, 2]} camera={{ position: [20, 17, 27], fov: 40, near: 0.5, far: 400 }} gl={{ antialias: true }}>
      <color attach="background" args={['#efc39d']} />
      <fog attach="fog" args={['#ecbf98', 60, 170]} />
      <hemisphereLight args={['#ffe3c4', '#7a3b25', 0.9]} />
      <directionalLight position={[34, 46, 18]} intensity={2.4} color="#fff1df" castShadow
        shadow-mapSize={[2048, 2048]} shadow-camera-left={-40} shadow-camera-right={40} shadow-camera-top={40} shadow-camera-bottom={-40} shadow-bias={-0.0004} />
      <Terrain />
      <Rocks />
      {(['navigation', 'meteorologist', 'comms', 'surface'] as RoleKey[]).map(r => <Corridor key={r} to={r} />)}
      {ROLES.map(r => <Module key={r} role={r} active={p.activeRole === r && !gatherNow} pinged={p.sentryOn && p.pinged.includes(r)} />)}
      <LandingPad />
      <Dish />
      {p.sentryOn && investigating && <RadarSweep />}
      {ROLES.map(r => (
        <Astronaut3D key={r} role={r} target={crewPos(r)} active={p.activeRole === r} traitor={p.traitor === r}
          tool={p.activeRole === r ? p.activeTool : undefined} speech={p.activeRole === r ? p.speech : undefined} onSpeechDone={p.activeRole === r ? p.onSpeechDone : undefined}
          onLine={p.activeRole === r ? setLineIdx : undefined} />
      ))}
      {(() => {
        const speaker = p.activeRole, line = p.speech?.lines[Math.min(lineIdx, (p.speech?.lines.length ?? 1) - 1)]
        if (!speaker || !line?.toRole || line.toRole === speaker) return null
        const to = line.toRole === 'all' ? ROLES.filter(r => r !== speaker) : [line.toRole]
        return to.map(r => <TalkLine key={`${speechKey}-${lineIdx}-${r}`} from={crewPos(speaker)} to={crewPos(r)} color={ROLE[speaker].color} broadcast={line.toRole === 'all'} />)
      })()}
      {p.threads.slice(-10).map((t, i) => {
        const a = crewPos(t.from), [bx, bz] = MOD[t.to].pos
        return <QuadraticBezierLine key={i} start={[a[0], 2, a[2]]} end={[bx, 3, bz]} mid={[(a[0] + bx) / 2, 9, (a[2] + bz) / 2]} color="#0e7c86" lineWidth={2.5} dashed dashScale={2} />
      })}
      {p.votes?.filter(v => v.suspect).map(v => {
        const a = crewPos(v.role), b = crewPos(v.suspect)
        return <Line key={v.role} points={[[a[0], 1.4, a[2]], [b[0], 1.4, b[2]]]} color={v.suspect === p.traitor ? '#1d7a4d' : '#b8332a'} lineWidth={3} dashed={v.suspect !== p.traitor} />
      })}
      <Lander p={p} />
      <Storm step={stormStep} />
      <Html position={[-32 + stormStep * 9, 16, -10]} center><div className="s3-label storm">Dust storm</div></Html>
      <OrbitControls makeDefault enableDamping dampingFactor={0.08} minDistance={14} maxDistance={95} maxPolarAngle={1.35} enablePan={false} />
      <CameraRig focus={focus} dist={dist} />
    </Canvas>
  )
}
