import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { OrderView } from '@/components/procurement/Display';
import { ContractPanel } from '@/components/procurement/Contract';
import { FulfilmentPanel } from '@/components/procurement/Fulfilment';
import { OrderActions } from '@/components/procurement/ProcurementControls';
import { CasesPanel, ReviewsPanel } from '@/components/procurement/Trust';
import { canDo, loadProject } from '@/lib/projects';
import { api } from '@/lib/server';

export const metadata: Metadata = { title: 'Order' };

export default async function ClientOrder({ params }: { params: Promise<{ id: string; orderId: string }> }) {
  const { id, orderId } = await params;
  if (!/^[0-9a-f-]{36}$/.test(orderId)) notFound();
  // One round trip for the whole page: the project, the order and its panels together (each answers only to a party).
  const [p, r, f, c, cases, reviews] = await Promise.all([
    loadProject(id),
    api<any>(`/v1/orders/${orderId}`), api<any>(`/v1/orders/${orderId}/fulfilment`), api<any>(`/v1/orders/${orderId}/contract`),
    api<any>(`/v1/orders/${orderId}/cases`), api<any>(`/v1/orders/${orderId}/reviews`),
  ]);
  if (!p || r.status !== 200 || r.data.projectId !== id) notFound();
  const o = r.data;
  return (
    <div className="stack">
      <nav aria-label="Breadcrumb" className="breadcrumbs"><ol><li><Link href={`/projects/${id}/rfqs`}>Procurement</Link></li><li aria-current="page">{o.reference}</li></ol></nav>
      <OrderView o={o} rfqHref={`/projects/${id}/rfqs/${o.rfq.id}`} />
      <OrderActions orderId={o.id} version={o.version} commands={o.commands} canClose={f.status === 200 ? f.data.close.canClose : false} />
      {c.status === 200 && <ContractPanel c={c.data} />}
      {f.status === 200 && <FulfilmentPanel f={f.data} milestones={c.status === 200 ? c.data.milestones : []} />}
      {cases.status === 200 && <CasesPanel data={cases.data} orderId={o.id} />}
      {reviews.status === 200 && <ReviewsPanel data={reviews.data} orderId={o.id} />}
      {canDo(p, 'payments.read') && <p className="small" style={{ margin: 0 }}>Every payment on this project, including ones not linked to an order, is on the <Link href={`/projects/${id}/payments`}>payments page</Link>.</p>}
    </div>
  );
}
