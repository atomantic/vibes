/// <reference types="vite/client" />

interface VibesTestHook {
  ready: boolean;
  tick: number;
  position: { x: number; y: number; z: number };
  yaw: number;
  camera: { yaw: number; pitch: number };
  acknowledgedInput: {
    sequence: number;
    moveX: number;
    moveZ: number;
    lookYaw: number;
  };
  setCamera: (yaw: number, pitch: number) => void;
  frames: number;
  contextLost: boolean;
  paused: boolean;
  avatar: import('./game/render/ThreeRenderer').AvatarDiagnostics;
  renderCamera: import('./game/render/ThreeRenderer').CameraDiagnostics;
  scenicTour: {
    active: boolean;
    shotIndex: number;
    shotCount: number;
    shotId: string | null;
    elapsedSeconds: number;
  };
}

interface Window {
  __VIBES_TEST__?: VibesTestHook;
}
