import { Briefcase, Building, Building2, Church, Home, Hospital, Hotel, Layers, PartyPopper, Rows3, School, Store, Warehouse } from 'lucide-react';
import type { BuildingType } from '@bw/domain';

/** An icon per building type, shared by the front page and the build flow (kept apart so the front page loads no design code). */
export const TYPE_ICON: Record<BuildingType, typeof Home> = {
  bungalow: Home, duplex: Building2, terrace: Rows3, apartments: Building, shops: Store, office: Briefcase, 'mixed-use': Layers,
  warehouse: Warehouse, hotel: Hotel, 'event-hall': PartyPopper, school: School, clinic: Hospital, worship: Church,
};
