/* Modified for Luotsi on 2026-12-21: independent branding and local desktop operation; original notices retained. */
import { useEffect, useState } from 'react';
import { BotAvatar } from '../../components/ui';
import { X_HANDLE, X_URL } from '../../lib/links';
import { useT } from '../../lib/i18n';
import { native } from '../../lib/native';
import { APPU_ORANGE, XLogo } from './art';
import { StepShell } from './StepShell';

/**
 * First run only: Luotsi on X for new features and tips. Follow on X opens it in the browser and goes on; Maybe
 * later goes on without.
 */
export function FollowStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }) {
  const t = useT();
  const [cheer, setCheer] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setCheer(1), 450);
    return () => clearTimeout(timer);
  }, []);
  const follow = () => {
    void native().openExternal(X_URL);
    onNext();
  };
  return (
    <StepShell
      hero={(
        <div className="relative size-[148px]">
          <BotAvatar color={APPU_ORANGE} size={140} cheerKey={cheer} />
          <span className="absolute end-0 bottom-0.5 flex size-11 items-center justify-center rounded-full bg-fg text-bg ring-[3px] ring-[var(--ab-content)]">
            <XLogo size={18} />
          </span>
        </div>
      )}
      title={t('onboarding.follow.title', { handle: X_HANDLE })}
      body={t('onboarding.follow.body')}
      width="sm"
      onBack={onBack}
      primary={{ title: t('onboarding.follow.button'), mark: <XLogo size={17} />, variant: 'ink', onClick: follow }}
      secondary={{ title: t('onboarding.maybeLater'), onClick: onNext }}
    />
  );
}
