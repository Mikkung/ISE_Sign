"use client";

import { useId, useState, type ComponentProps } from "react";

export function DocumentFileInput(props: Omit<ComponentProps<"input">, "type" | "multiple" | "onChange">) {
  const [file, setFile] = useState<File>();
  const descriptionId = useId();
  const describedBy = [props["aria-describedby"], file && descriptionId].filter(Boolean).join(" ");
  return (
    <>
      <input {...props} type="file" aria-describedby={describedBy || undefined}
        onChange={event => setFile(event.currentTarget.files?.[0])} />
      {file && <span id={descriptionId} className="mt-1 block break-words text-xs text-slate-600">
        {file.name} ({new Intl.NumberFormat("en", { maximumFractionDigits: 1 }).format(file.size / 1024)} KB)
      </span>}
    </>
  );
}
