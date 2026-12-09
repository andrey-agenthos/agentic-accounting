import { createFileRoute } from '@tanstack/react-router';
import { OnboardingPage } from '@/features/onboarding/onboarding-page';

export const Route = createFileRoute('/onboarding')({
  validateSearch: (raw: Record<string, unknown>): { step: number } => {
    const n = Number(raw['step']);
    return { step: Number.isInteger(n) && n >= 1 && n <= 3 ? n : 1 };
  },
  component: function Page() {
    const { step } = Route.useSearch();
    return <OnboardingPage step={step} />;
  },
});
