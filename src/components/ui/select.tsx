import * as React from "react";
import { cn } from "@/lib/utils";

export type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement>;

export function Select({ className, ...props }: SelectProps) {
  return (
    <select
      className={cn(
        "glass h-11 w-full rounded-md px-3 text-sm outline-none focus-ring",
        className,
      )}
      {...props}
    />
  );
}
