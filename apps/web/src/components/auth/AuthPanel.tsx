import Image from 'next/image';
import { APP_NAME } from '@/config/brand';

/**
 * The illustrated half of the auth split (desktop only — a phone gets the
 * form alone, as the client app does).
 *
 * The client app's onboarding illustration — a grocer in green with a full
 * paper bag — on its own mint ground, with one line under it. Purely
 * decorative, so the image carries an empty alt and the quote beside it
 * carries any meaning.
 */
export function AuthPanel({ kicker, line }: { kicker: string; line: string }) {
  return (
    <aside className="authpanel" aria-label={`About ${APP_NAME}`}>
      <div className="authpanel__art">
        <Image
          src="/brand/onboarding-2.png"
          alt=""
          width={960}
          height={1111}
          sizes="(min-width: 900px) 40vw, 0px"
          className="authpanel__img"
        />
      </div>

      <blockquote className="authpanel__quote">
        <p className="auth-eyebrow authpanel__kicker">{kicker}</p>
        <p className="authpanel__line">{line}</p>
      </blockquote>
    </aside>
  );
}
