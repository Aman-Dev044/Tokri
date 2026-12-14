import { ShopIcon } from '@/components/shop/icons';
import { APP_NAME } from '@/config/brand';

/**
 * The top half of the client app's login screen: a green disc with the bag
 * in it, "Welcome to …" in Poppins Bold, and one line of promise in grey —
 * all on the mint ground, above the white card that holds the form.
 *
 * Server-rendered and static. The page owns its `<h1>` here; the form card
 * below titles itself with an `<h2>`.
 */
export function AuthWelcome({ line }: { line: string }) {
  return (
    <header className="authhero">
      <span className="authhero__badge" aria-hidden="true">
        <ShopIcon name="bag" size={42} />
      </span>
      <h1 className="authhero__title">Welcome to {APP_NAME}</h1>
      <p className="authhero__sub">{line}</p>
    </header>
  );
}
