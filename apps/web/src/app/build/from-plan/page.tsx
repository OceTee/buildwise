import type { Metadata } from 'next';
import { PlanTo3D } from '@/components/plan3d/PlanTo3D';

export const metadata: Metadata = {
  title: 'Your plan in 3D',
  description: 'Upload a floor-plan drawing (a PDF or a picture) and see its walls, doors and windows in 3D, measured from the drawing.',
};

export default function FromPlan() {
  return <PlanTo3D />;
}
