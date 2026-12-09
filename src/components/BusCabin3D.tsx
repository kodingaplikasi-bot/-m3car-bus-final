import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildExecutiveCoach, type CoachSceneObjects } from '../three/coachBuilder.ts';
import type { VisualSeatState } from '../three/seatBuilder.ts';
import type { CameraPresetId, PublicSeatState, SeatLayoutType } from '../types/bus.ts';

interface BusCabin3DProps {
  seats: PublicSeatState[];
  selectedSeats: number[];
  cameraPreset: CameraPresetId;
  cameraRequestTick: number;
  zoomRequest: { delta: number; tick: number };
  roofOpen: boolean;
  routeLedLabel?: string;
  seatCount?: number;
  seatLayout?: SeatLayoutType;
  onSeatTap: (seatNumber: number) => void;
  onCameraPresetSync?: (preset: CameraPresetId | null) => void;
}

const CAMERA_PRESETS: Record<
  CameraPresetId,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  overview: { pos: [4.6, 3.6, -5.2], target: [0, 0.6, 0.25] },
  front: { pos: [0.0, 1.52, -6.25], target: [0, 0.82, -1.2] },
  back: { pos: [0.0, 1.45, 4.15], target: [0, 0.65, -1.6] },
  side: { pos: [-7.4, 1.35, 0.25], target: [0, 0.65, 0.25] },
  top: { pos: [0.01, 9.2, 0.25], target: [0, 0.3, 0.25] },
};

// Module-scope reusable math objects (zero GC in render loop)
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _rayOriginDir = new THREE.Vector3();
const _pointerNdc = new THREE.Vector2();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export default function BusCabin3D({
  seats,
  selectedSeats,
  cameraPreset,
  cameraRequestTick,
  zoomRequest,
  roofOpen,
  routeLedLabel = 'LABUAN  →  KALIDERES',
  seatCount = 20,
  seatLayout = '2-2',
  onSeatTap,
  onCameraPresetSync,
}: BusCabin3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  // Refs to keep Three.js instance stable across React state updates
  const onSeatTapRef = useRef(onSeatTap);
  onSeatTapRef.current = onSeatTap;
  const onPresetSyncRef = useRef(onCameraPresetSync);
  onPresetSyncRef.current = onCameraPresetSync;
  const latestStateRef = useRef({ seats, selectedSeats, roofOpen, routeLedLabel });
  latestStateRef.current = { seats, selectedSeats, roofOpen, routeLedLabel };

  const sceneControllerRef = useRef<{
    syncSeats: (seats: PublicSeatState[], selected: number[]) => void;
    applyCameraPreset: (preset: CameraPresetId) => void;
    applyZoomDelta: (delta: number) => void;
    setRoofOpen: (open: boolean) => void;
    setRouteLabel: (label: string) => void;
  } | null>(null);

  // Initialize Three.js WebGL scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = container.clientWidth || 360;
    const height = container.clientHeight || 480;
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1120);
    scene.fog = new THREE.FogExp2(0x0b1120, 0.032);

    // Studio procedural environment reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 60);
    const initial = CAMERA_PRESETS.overview;
    camera.position.set(...initial.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...initial.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.075;
    controls.enableRotate = true;
    controls.enableZoom = true;
    controls.enablePan = true;
    controls.rotateSpeed = 0.85;
    controls.zoomSpeed = 0.95;
    controls.minDistance = 2.2;
    controls.maxDistance = 15.5;
    controls.minPolarAngle = 0.08;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minAzimuthAngle = -Infinity;
    controls.maxAzimuthAngle = Infinity;
    controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    controls.update();

    // Balanced 3-point + cabin overhead lighting rig (<= 2 shadow casters)
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 0.72);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.9);
    keyLight.position.set(5, 9, -4);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 26;
    keyLight.shadow.camera.left = -6;
    keyLight.shadow.camera.right = 6;
    keyLight.shadow.camera.top = 6;
    keyLight.shadow.camera.bottom = -6;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.75);
    rimLight.position.set(-6, 5, 6);
    scene.add(rimLight);

    // Subtle interior cabin warm overhead fill lights (no shadows for Android speed)
    const cabinFillFront = new THREE.PointLight(0xfffbeb, 1.4, 9, 1.5);
    cabinFillFront.position.set(0, 1.75, -1.6);
    scene.add(cabinFillFront);

    const cabinFillRear = new THREE.PointLight(0xfffbeb, 1.4, 9, 1.5);
    cabinFillRear.position.set(0, 1.75, 2.0);
    scene.add(cabinFillRear);

    // Build Executive Bus Coach & Seats (default 20 seats, or dynamic from Admin)
    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    const coach: CoachSceneObjects = buildExecutiveCoach(
      maxAnisotropy,
      !isSoftwareGl,
      isSoftwareGl,
      seatCount,
      seatLayout,
    );
    coach.setRoofOpen(latestStateRef.current.roofOpen);
    coach.setRouteLabel(latestStateRef.current.routeLedLabel);
    scene.add(coach.root);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Raycaster strictly targeting Layer 1 seat collision proxies
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);

    // On-demand render scheduler with software-WebGL afterDraw pacing
    let frameId = 0;
    let disposed = false;
    let renderBusy = false;
    let renderDirty = false;
    let transitionActive = false;
    let lastTransitionTime = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;

        const now = performance.now();
        const delta = Math.min((now - lastTransitionTime) / 1000, 0.1);
        lastTransitionTime = now;

        if (transitionActive) {
          const dampLambda = isSoftwareGl ? 18 : 7.5;
          camera.position.x = THREE.MathUtils.damp(camera.position.x, _targetPos.x, dampLambda, delta);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _targetPos.y, dampLambda, delta);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _targetPos.z, dampLambda, delta);

          controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetLook.x, dampLambda, delta);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetLook.y, dampLambda, delta);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetLook.z, dampLambda, delta);

          const distPos = camera.position.distanceToSquared(_targetPos);
          const distLook = controls.target.distanceToSquared(_targetLook);
          if (distPos < 0.0005 && distLook < 0.0005) {
            camera.position.copy(_targetPos);
            controls.target.copy(_targetLook);
            transitionActive = false;
          } else {
            renderDirty = true;
          }
        }

        const needsMoreDamping = controls.update();
        if (needsMoreDamping && controls.enableDamping) {
          renderDirty = true;
        }

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty && !disposed) {
            requestRender();
          }
        };

        if (isSoftwareGl) {
          afterDraw(done);
        } else {
          done();
        }
      });
    }

    // Cancel scripted camera transition immediately when user touches/drags
    const handleControlsStart = () => {
      if (transitionActive) {
        transitionActive = false;
      }
      onPresetSyncRef.current?.(null);
    };
    const handleControlsChange = () => {
      requestRender();
    };
    controls.addEventListener('start', handleControlsStart);
    controls.addEventListener('change', handleControlsChange);

    // Tap vs drag disambiguation for touch & mouse
    let pointerStartX = 0;
    let pointerStartY = 0;
    let pointerStartTime = 0;
    let activePointerId: number | null = null;
    let hoveredSeatNumber: number | null = null;
    let lastHoverTime = 0;

    function updatePointerNdc(clientX: number, clientY: number) {
      const rect = renderer.domElement.getBoundingClientRect();
      _pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      _pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    }

    function pickSeat(clientX: number, clientY: number): number | null {
      updatePointerNdc(clientX, clientY);
      raycaster.setFromCamera(_pointerNdc, camera);
      const hits = raycaster.intersectObjects(coach.hitProxies, false);
      if (hits.length > 0) {
        const seatNum = hits[0].object.userData.seatNumber;
        return typeof seatNum === 'number' ? seatNum : null;
      }
      return null;
    }

    const handlePointerDown = (e: PointerEvent) => {
      if (!e.isPrimary) return;
      activePointerId = e.pointerId;
      pointerStartX = e.clientX;
      pointerStartY = e.clientY;
      pointerStartTime = performance.now();
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (activePointerId !== e.pointerId) return;
      activePointerId = null;

      const dx = e.clientX - pointerStartX;
      const dy = e.clientY - pointerStartY;
      const dist = Math.hypot(dx, dy);
      const elapsed = performance.now() - pointerStartTime;

      // Only treat as seat tap if user did not drag/orbit
      if (dist < 10 && elapsed < 420) {
        const picked = pickSeat(e.clientX, e.clientY);
        if (picked !== null) {
          onSeatTapRef.current(picked);
        }
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const now = performance.now();
      if (now - lastHoverTime < 45) return;
      lastHoverTime = now;

      const picked = pickSeat(e.clientX, e.clientY);
      if (picked !== hoveredSeatNumber) {
        if (hoveredSeatNumber !== null) {
          coach.seats[hoveredSeatNumber - 1]?.setHoverHighlight(false);
        }
        hoveredSeatNumber = picked;
        if (hoveredSeatNumber !== null) {
          coach.seats[hoveredSeatNumber - 1]?.setHoverHighlight(true);
          renderer.domElement.style.cursor = 'pointer';
        } else {
          renderer.domElement.style.cursor = 'grab';
        }
        requestRender();
      }
    };

    const domEl = renderer.domElement;
    domEl.style.cursor = 'grab';
    domEl.addEventListener('pointerdown', handlePointerDown);
    domEl.addEventListener('pointerup', handlePointerUp);
    domEl.addEventListener('pointermove', handlePointerMove);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
      requestRender();
    };
    domEl.addEventListener('webglcontextlost', handleContextLost);
    domEl.addEventListener('webglcontextrestored', handleContextRestored);

    // ResizeObserver for crisp responsive Android & desktop viewport sizing
    const handleResize = () => {
      if (!container || disposed) return;
      const w = container.clientWidth || 360;
      const h = container.clientHeight || 480;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      requestRender();
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    sceneControllerRef.current = {
      syncSeats: (nextSeats, nextSelected) => {
        const selectedSet = new Set(nextSelected);
        for (const s of nextSeats) {
          const seatObj = coach.seats[s.seatNumber - 1];
          if (!seatObj) continue;
          let visual: VisualSeatState = s.status;
          if (s.status === 'available' && selectedSet.has(s.seatNumber)) {
            visual = 'selected';
          }
          seatObj.setVisualState(visual);
        }
        requestRender();
      },
      applyCameraPreset: (preset) => {
        const cfg = CAMERA_PRESETS[preset];
        _targetPos.set(...cfg.pos);
        _targetLook.set(...cfg.target);
        lastTransitionTime = performance.now();
        transitionActive = true;
        requestRender();
      },
      applyZoomDelta: (delta) => {
        transitionActive = false;
        _rayOriginDir.subVectors(camera.position, controls.target);
        const currentDist = _rayOriginDir.length();
        const nextDist = THREE.MathUtils.clamp(
          currentDist * (delta > 0 ? 0.8 : 1.25),
          controls.minDistance,
          controls.maxDistance,
        );
        _rayOriginDir.normalize().multiplyScalar(nextDist);
        camera.position.copy(controls.target).add(_rayOriginDir);
        controls.update();
        requestRender();
      },
      setRoofOpen: (open) => {
        coach.setRoofOpen(open);
        requestRender();
      },
      setRouteLabel: (label) => {
        coach.setRouteLabel(label);
        requestRender();
      },
    };

    // Apply initial seat status sync immediately after build
    sceneControllerRef.current.syncSeats(
      latestStateRef.current.seats,
      latestStateRef.current.selectedSeats,
    );

    // Initial render
    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', handleControlsStart);
      controls.removeEventListener('change', handleControlsChange);
      controls.dispose();
      domEl.removeEventListener('pointerdown', handlePointerDown);
      domEl.removeEventListener('pointerup', handlePointerUp);
      domEl.removeEventListener('pointermove', handlePointerMove);
      domEl.removeEventListener('webglcontextlost', handleContextLost);
      domEl.removeEventListener('webglcontextrestored', handleContextRestored);
      coach.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (domEl.parentNode === container) {
        container.removeChild(domEl);
      }
      sceneControllerRef.current = null;
    };
  }, [seatCount, seatLayout]);

  // Sync seat statuses & selection changes without recreating scene
  useEffect(() => {
    sceneControllerRef.current?.syncSeats(seats, selectedSeats);
  }, [seats, selectedSeats]);

  // Trigger camera preset transitions
  useEffect(() => {
    if (cameraRequestTick > 0) {
      sceneControllerRef.current?.applyCameraPreset(cameraPreset);
    }
  }, [cameraPreset, cameraRequestTick]);

  // Trigger zoom button deltas
  useEffect(() => {
    if (zoomRequest.tick > 0) {
      sceneControllerRef.current?.applyZoomDelta(zoomRequest.delta);
    }
  }, [zoomRequest]);

  // Toggle cutaway roof vs full roof
  useEffect(() => {
    sceneControllerRef.current?.setRoofOpen(roofOpen);
  }, [roofOpen]);

  // Sync 3D LED destination board with active route direction
  useEffect(() => {
    sceneControllerRef.current?.setRouteLabel(routeLedLabel);
  }, [routeLedLabel]);

  return (
    <div className="relative w-full h-full bg-[#0B1120]">
      <div ref={mountRef} className="w-full h-full touch-canvas" aria-label="Kabin 3D M3CAR BUS" />
      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0B1120]/95 p-6 text-center">
          <div className="max-w-sm rounded-xl border border-white/10 bg-slate-900 p-5">
            <p className="text-sm font-semibold text-white">Tampilan 3D sedang dipulihkan</p>
            <p className="mt-1 text-xs text-slate-400">
              Anda tetap dapat memilih kursi melalui daftar kursi cepat di bawah.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
