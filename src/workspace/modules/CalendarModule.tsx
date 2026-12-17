// Placeholder workspace module: Calendar.
// Full implementation lands in a later task. This exists so the route table
// can lazy-load a real module and Vite can split it into its own chunk.
//
import React from 'react';

export default function CalendarModule(): React.ReactNode {
  return (
    <div className="p-6">
      <h2 className="text-xl font-semibold text-[#0f172a]">Calendar</h2>
      <p className="mt-1 text-[12px] text-[#5b6a80]">
        Calendar module — full implementation in a later task.
      </p>
    </div>
  );
}
