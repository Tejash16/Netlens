import * as React from 'react';
import { cn } from '@/lib/utils';

type Variant = 'default' | 'outline' | 'solid' | 'success' | 'warning' | 'danger';

const variants: Record<Variant, string> = {
  default: 'bg-muted/70 text-foreground border-transparent',
  outline: 'border-border text-muted-foreground bg-transparent',
  solid: 'bg-primary text-primary-foreground border-transparent',
  success: 'bg-status-success/15 text-status-success border-status-success/25',
  warning: 'bg-status-redirect/15 text-status-redirect border-status-redirect/25',
  danger: 'bg-destructive/15 text-destructive border-destructive/25',
};

export function Badge({
  className,
  variant = 'default',
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { variant?: Variant }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-2xs font-medium leading-none',
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}
