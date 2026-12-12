import { Coffee, Laptop, Music, Sparkles } from 'lucide-react';
import type { IntentId } from '../types/radar';

interface IntentIconProps {
  intent: IntentId;
  className?: string;
}

export function IntentIcon({ intent, className = 'w-4 h-4' }: IntentIconProps) {
  switch (intent) {
    case 'coffee':
      return <Coffee className={className} strokeWidth={2} aria-hidden="true" />;
    case 'cowork':
      return <Laptop className={className} strokeWidth={2} aria-hidden="true" />;
    case 'event':
      return <Music className={className} strokeWidth={2} aria-hidden="true" />;
    case 'social':
      return <Sparkles className={className} strokeWidth={2} aria-hidden="true" />;
  }
}
