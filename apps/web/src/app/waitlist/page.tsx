import type { Metadata } from 'next';
import { Inter, Inter_Tight } from 'next/font/google';
import { Waitlist } from './Waitlist';
import './waitlist.css';

// The launch pack's type (Inter Tight titles, Inter text), self-hosted by next/font so no request leaves for Google.
const text = Inter({ subsets: ['latin', 'vietnamese'], weight: ['400', '500', '600'], variable: '--wl-font-text', display: 'swap' });
const title = Inter_Tight({ subsets: ['latin', 'vietnamese'], weight: ['600', '700'], variable: '--wl-font-title', display: 'swap' });

export const metadata: Metadata = {
  title: 'Join the waitlist',
  description: 'Kọ́léNest shows your building in 3D, the materials it needs, what they cost and sellers near you. Join the waitlist as a builder, seller or professional.',
};

/** The pre-launch waitlist. Sign-ups go to our API (`POST /v1/waitlist`), which also copies them to the owner's sheet. */
export default function WaitlistPage() {
  return (
    <div className={`wl ${text.variable} ${title.variable}`}>
      <Waitlist />
    </div>
  );
}
