import { useState, useRef, useEffect } from 'react';
import type { User } from '@avaya/infinity-agent-sdk';
import { useUserStatus } from '@/hooks/useUserStatus';
import { useCxLogin } from '@/hooks/useCxLogin';
import { ProfileChip } from './ProfileChip';
import { AvatarDropdown } from './AvatarDropdown';
import { CxMenu } from '@/components/shared/CxMenu';
import { Separator } from '@/components/ui/separator';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { VisuallyHidden } from '@radix-ui/react-visually-hidden';
import { useNotifications } from '@/components/notifications/NotificationProvider';
import { strings } from '@/locales/en';

interface UserProfileProps {
  user: User;
  onSignOut?: () => Promise<void>;
}

/**
 * UserProfile Component
 *
 * Header controls: CxMenu (login, change status, logout), divider, and ProfileChip (identity + read-only status).
 */
function UserProfile({ user, onSignOut }: UserProfileProps) {
  const [showAvatarDropdown, setShowAvatarDropdown] = useState(false);
  const [cxMenuOpen, setCxMenuOpen] = useState(false);

  const [logoutPending, setLogoutPending] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const mounted = useRef(true);
  const { addNotification } = useNotifications();
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const performLogout = async () => {
    if (pendingRef.current || !onSignOut) return;
    pendingRef.current = true;
    setLogoutPending(true);
    setLogoutError(null);
    try { await onSignOut(); }
    catch {
      if (mounted.current) {
        setLogoutError(strings.signOut.failureHelp);
        addNotification({ id: 'sign-out-failed', level: 'error',
          title: strings.signOut.failed, description: strings.signOut.failureHelp });
      }
    } finally {
      pendingRef.current = false;
      if (mounted.current) setLogoutPending(false);
    }
  };

  const statusHook = useUserStatus(user);
  const cxLoginHook = useCxLogin(user, {
    onSuccess: () => setCxMenuOpen(false),
    isCxMenuOpen: cxMenuOpen,
  });

  return (
    <>
      <div className="flex items-center gap-3">
        <CxMenu
          user={user}
          open={cxMenuOpen}
          onOpenChange={setCxMenuOpen}
          currentStatus={statusHook.currentStatus}
          statusReasonCodes={statusHook.reasonCodes}
          statusChangeLoading={statusHook.statusChangeLoading}
          onChangeStatus={statusHook.changeStatus}
          {...cxLoginHook}
        />

        <Separator
          orientation="vertical"
          className="h-8"
          decorative
          aria-hidden="true"
        />

        <ProfileChip
          fullName={user.userFullName}
          email={user.userEmail}
          status={statusHook.currentStatus}
          isLoggedInToCx={user.isLoggedInToCx}
          onProfileMenuClick={() => setShowAvatarDropdown(true)}
        />
      </div>

      <Dialog open={showAvatarDropdown} onOpenChange={setShowAvatarDropdown}>
        <DialogContent
          position="top-right"
          className="w-[320px] max-h-[80vh] overflow-y-auto"
          onPointerDownOutside={(event) => {
            const target = event.target;
            if (target instanceof Element && target.closest('[role="listbox"]')) {
              event.preventDefault();
            }
          }}
          onInteractOutside={(event) => {
            const target = event.target;
            if (target instanceof Element && target.closest('[role="listbox"]')) {
              event.preventDefault();
            }
          }}
        >
          <VisuallyHidden>
            <DialogTitle>{strings.userProfile.profileMenu}</DialogTitle>
          </VisuallyHidden>
          <AvatarDropdown
            user={user}
            onSignOut={() => void performLogout()}
            logoutPending={logoutPending}
            logoutError={logoutError}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

export default UserProfile;
