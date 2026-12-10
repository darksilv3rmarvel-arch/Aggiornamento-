import 'dotenv/config';
import { getAuth } from 'firebase-admin/auth';
import { getFirebaseAdminApp, type NovaRole } from '../firebase-auth-middleware.ts';

async function main() {
  const target = (process.argv[2] || '').trim();
  const rawRole = (process.argv[3] || 'MANAGER').trim().toUpperCase();
  const role: NovaRole = rawRole === 'USER' ? 'USER' : 'MANAGER';

  if (!target) {
    console.error('Uso: npx tsx scripts/grant-manager-role.ts <uid-oppure-email> [MANAGER|USER]');
    process.exit(1);
  }

  const app = getFirebaseAdminApp();
  const auth = getAuth(app);

  const user = target.includes('@')
    ? await auth.getUserByEmail(target)
    : await auth.getUser(target);

  const currentClaims = (user.customClaims || {}) as Record<string, unknown>;
  await auth.setCustomUserClaims(user.uid, {
    ...currentClaims,
    role,
  });

  console.log(
    JSON.stringify({
      ok: true,
      uid: user.uid,
      email: user.email || null,
      assignedRole: role,
    })
  );
}

main().catch((err) => {
  console.error('Errore assegnazione ruolo Firebase Custom Claims:', err instanceof Error ? err.message : err);
  process.exit(1);
});
