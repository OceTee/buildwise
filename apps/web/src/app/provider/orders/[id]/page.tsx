import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { OrderView } from '@/components/procurement/Display';
import { ContractPanel } from '@/components/procurement/Contract';
import { FulfilmentPanel } from '@/components/procurement/Fulfilment';
import { OrderActions } from '@/components/procurement/ProcurementControls';
import { CasesPanel, ReviewsPanel } from '@/components/procurement/Trust';
import { api, getMe } from '@/lib/server';

export const metadata: Metadata = { title: 'Order', robots: { index: false } };

export default async function ProviderOrder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = getMe();
  // One round trip for the whole page: the order and its panels are fetched together, and alongside who is signed in
  // (each answers only to a party).
  const all = /^[0-9a-f-]{36}$/.test(id) ? Promise.all([
    api<any>(`/v1/orders/${id}`), api<any>(`/v1/orders/${id}/fulfilment`), api<any>(`/v1/orders/${id}/contract`),
    api<any>(`/v1/orders/${id}/cases`), api<any>(`/v1/orders/${id}/reviews`),
  ]) : null;
  all?.catch(() => undefined); // a redirect below must not leave it unhandled
  if (!(await me)) redirect(`/sign-in?next=/provider/orders/${id}`);
  if (!all) notFound();
  const [r, f, c, cases, reviews] = await all;
  if (r.status !== 200 || r.data.side !== 'provider') notFound();
  const o = r.data;
  return (
    <div className="stack">
      <nav aria-label="Breadcrumb" className="breadcrumbs"><ol><li><Link href="/provider/rfqs">Requests for quotes</Link></li><li aria-current="page">{o.reference}</li></ol></nav>
      <OrderView o={o} rfqHref={`/provider/rfqs/${o.rfq.id}`} />
      <OrderActions orderId={o.id} version={o.version} commands={o.commands} />
      {c.status === 200 && <ContractPanel c={c.data} />}
      {f.status === 200 && <FulfilmentPanel f={f.data} milestones={c.status === 200 ? c.data.milestones : []} />}
      {cases.status === 200 && <CasesPanel data={cases.data} orderId={o.id} />}
      {reviews.status === 200 && <ReviewsPanel data={reviews.data} orderId={o.id} />}
    </div>
  );
}
