"use client";

import { useState } from "react";

export function PasswordInput() {
  const [visible, setVisible] = useState(false);

  return (
    <div>
      <label htmlFor="staff-password" className="text-sm font-medium text-slate-700">Password</label>
      <div className="mt-1 flex rounded border border-slate-300 focus-within:ring-2 focus-within:ring-ise-maroon">
        <input
          id="staff-password"
          name="password"
          type={visible ? "text" : "password"}
          autoComplete="current-password"
          required
          className="min-w-0 flex-1 rounded-l px-3 py-2 focus:outline-none"
        />
        <button
          type="button"
          aria-controls="staff-password"
          onClick={() => setVisible(!visible)}
          className="rounded-r px-3 text-sm font-semibold text-ise-maroon focus-visible:outline focus-visible:outline-2 focus-visible:outline-ise-maroon"
        >
          {visible ? "Hide password" : "Show password"}
        </button>
      </div>
    </div>
  );
}
