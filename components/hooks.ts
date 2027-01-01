import { useSyncExternalStore } from 'react';
import { job } from '@/lib/job';
export const useJob = () => useSyncExternalStore(job.subscribe, job.get, () => null);
