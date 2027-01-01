'use client';
import { useEffect, useSyncExternalStore } from 'react';
import { Home } from '@/components/Home';
import { DocView } from '@/components/DocView';
import { LiveView } from '@/components/LiveView';
import { useJob } from '@/components/hooks';

const onHash = (f: () => void) => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); };

export default function Page() {
  const id = useSyncExternalStore(onHash, () => location.hash.slice(1), () => null);
  const job = useJob();
  useEffect(() => { scrollTo(0, 0); }, [id]);
  if (id === null) return null;
  if (!id) return <Home />;
  if (job?.kind === 'directo' && job.doc.id === id) return <LiveView />;
  return <DocView key={id} id={id} />;
}
