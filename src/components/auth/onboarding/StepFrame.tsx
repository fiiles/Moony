import type { FormEvent, ReactNode } from 'react';

/**
 * One wizard step as a form: the body scrolls when the window is small, the nav row stays below
 * it so the primary button never leaves the viewport (the window's minimum is 1024 × 700). Enter
 * in a field submits the step's primary action and nothing else: every other button in a step is
 * `type="button"`.
 */
export function StepFrame({
  onSubmit,
  nav,
  testId,
  children,
}: {
  onSubmit: () => void;
  nav: ReactNode;
  testId: string;
  children: ReactNode;
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <form
      noValidate
      onSubmit={submit}
      data-testid={testId}
      className="onboarding-step flex min-h-0 flex-1 flex-col"
    >
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-1">{children}</div>
      <div className="shrink-0 pt-3">{nav}</div>
    </form>
  );
}

/** The step's buttons: back on the left, the primary action on the right. */
export function StepNav({ back, forward }: { back?: ReactNode; forward: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      {back ?? <span />}
      {forward}
    </div>
  );
}
