import { ConditionPresetId, SurfaceCondition } from '../types/vinyl.ts';

export const DEFAULT_SURFACE_CONDITION: SurfaceCondition = {
  pureHiFi: true,
  surfaceHiss: 0.65,
  dustCrackle: 0.15,
  scratchesCount: 0,
  scratchesSeverity: 0.35,
  warpMm: 0.15,
  offCenterMm: 0.06,
  grooveEcho: 0.4,
  motorRumble: 0.35,
  mainsHumLevel: 0.05,
  mainsHumHz: 60,
  groundLift: false,
};

export const CONDITION_PRESETS: Record<
  ConditionPresetId,
  { label: string; subtitle: string; condition: Partial<SurfaceCondition> }
> = {
  mint: {
    label: 'Mint (Nuevo)',
    subtitle: 'Prensado audiófilo impecable',
    condition: {
      pureHiFi: false,
      surfaceHiss: 0.35,
      dustCrackle: 0.03,
      scratchesCount: 0,
      scratchesSeverity: 0.0,
      warpMm: 0.04,
      offCenterMm: 0.02,
      grooveEcho: 0.35,
      motorRumble: 0.25,
      mainsHumLevel: 0.03,
    },
  },
  vg_plus: {
    label: 'VG+ (Usado cuidado)',
    subtitle: 'Copia de colección con pátina sutil',
    condition: {
      pureHiFi: false,
      surfaceHiss: 0.75,
      dustCrackle: 0.22,
      scratchesCount: 2,
      scratchesSeverity: 0.4,
      warpMm: 0.22,
      offCenterMm: 0.10,
      grooveEcho: 0.65,
      motorRumble: 0.45,
      mainsHumLevel: 0.08,
    },
  },
  crate_digging: {
    label: 'Crate Digging (Polvoriento)',
    subtitle: 'Encontrado en batea de 12" club',
    condition: {
      pureHiFi: false,
      surfaceHiss: 1.35,
      dustCrackle: 0.95,
      scratchesCount: 5,
      scratchesSeverity: 0.85,
      warpMm: 0.65,
      offCenterMm: 0.32,
      grooveEcho: 1.0,
      motorRumble: 0.85,
      mainsHumLevel: 0.22,
    },
  },
  thrift_store: {
    label: 'Thrift Store (Castigado)',
    subtitle: 'Alabeo, estática marcada y rayones',
    condition: {
      pureHiFi: false,
      surfaceHiss: 2.1,
      dustCrackle: 1.8,
      scratchesCount: 10,
      scratchesSeverity: 1.45,
      warpMm: 1.35,
      offCenterMm: 0.75,
      grooveEcho: 1.4,
      motorRumble: 1.25,
      mainsHumLevel: 0.45,
    },
  },
};
