import {
  GoogleAuthProvider,
  User,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { FIREBASE_META, auth, db } from './config';
import { OperationType, clampString, handleFirestoreError } from './errorHandler';
import { UserProfile, UserRole } from '../types';

export interface ResolvedAuthIdentity {
  role: UserRole;
  assignedCategories: string[];
  profile: UserProfile | null;
}

/**
 * Phone OTP authentication is intentionally prepared as a non-billed placeholder.
 * Activating SMS OTP in Firebase Auth requires billing review/Blaze quota thresholds.
 */
export const PHONE_AUTH_STATUS = {
  enabled: false,
  reason: 'Prepared for future activation — requires SMS quota/billing approval in Firebase Console.',
} as const;

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export async function signInWithGoogle(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  await ensureUserProfileDocument(cred.user);
  return cred.user;
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  await ensureUserProfileDocument(cred.user);
  return cred.user;
}

export async function registerWithEmail(params: {
  displayName: string;
  email: string;
  password: string;
  phone?: string;
  city?: string;
  customerType?: UserProfile['customerType'];
}): Promise<User> {
  const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
  const cleanName = clampString(params.displayName, 120) || 'WALLDECOR99 Customer';
  await updateProfile(cred.user, { displayName: cleanName });

  await ensureUserProfileDocument(cred.user, {
    displayName: cleanName,
    phone: params.phone,
    city: params.city,
    customerType: params.customerType,
  });

  try {
    await sendEmailVerification(cred.user);
  } catch {
    // Verification email send may be rate-limited; user can resend from Profile
  }
  return cred.user;
}

export async function sendPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function resendVerificationEmail(): Promise<void> {
  if (!auth.currentUser) throw new Error('No authenticated user.');
  await sendEmailVerification(auth.currentUser);
}

export async function logoutUser(): Promise<void> {
  await signOut(auth);
}

/**
 * Ensures /users/{uid} exists with strict blueprint fields and default role='customer'.
 * Role escalation is strictly blocked in firestore.rules and handled solely via /admins & /staff.
 */
export async function ensureUserProfileDocument(
  user: User,
  overrides?: {
    displayName?: string;
    phone?: string;
    city?: string;
    customerType?: UserProfile['customerType'];
  }
): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as Record<string, unknown>;
      return {
        uid: String(data.uid || user.uid),
        email: String(data.email || user.email || ''),
        displayName: String(data.displayName || user.displayName || 'WALLDECOR99 Member'),
        phone: typeof data.phone === 'string' ? data.phone : undefined,
        city: typeof data.city === 'string' ? data.city : undefined,
        customerType: (data.customerType as UserProfile['customerType']) || 'Homeowner',
        role: (data.role as UserRole) || 'customer',
        photoURL: typeof data.photoURL === 'string' ? data.photoURL : undefined,
        preferredLanguage: (data.preferredLanguage as UserProfile['preferredLanguage']) || 'en',
      };
    }

    const payload: Record<string, unknown> = {
      uid: user.uid,
      email: clampString(user.email || `${user.uid}@walldecor99.local`, 160),
      displayName: clampString(overrides?.displayName || user.displayName || 'WALLDECOR99 Member', 120),
      customerType: overrides?.customerType || 'Homeowner',
      role: 'customer',
      preferredLanguage: 'en',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (overrides?.phone) payload.phone = clampString(overrides.phone, 32);
    if (overrides?.city) payload.city = clampString(overrides.city, 80);
    if (user.photoURL && !user.photoURL.startsWith('data:')) {
      payload.photoURL = clampString(user.photoURL, 500);
    }

    await setDoc(ref, payload);
    return {
      uid: user.uid,
      email: String(payload.email),
      displayName: String(payload.displayName),
      phone: overrides?.phone,
      city: overrides?.city,
      customerType: (payload.customerType as UserProfile['customerType']) || 'Homeowner',
      role: 'customer',
      photoURL: typeof payload.photoURL === 'string' ? payload.photoURL : undefined,
      preferredLanguage: 'en',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateOwnUserProfile(
  uid: string,
  updates: Partial<Pick<UserProfile, 'displayName' | 'phone' | 'city' | 'customerType' | 'preferredLanguage'>>
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) clean.displayName = clampString(updates.displayName, 120) || 'Member';
    if (updates.phone !== undefined) clean.phone = clampString(updates.phone, 32);
    if (updates.city !== undefined) clean.city = clampString(updates.city, 80);
    if (updates.customerType !== undefined) clean.customerType = updates.customerType;
    if (updates.preferredLanguage !== undefined) clean.preferredLanguage = updates.preferredLanguage;
    await updateDoc(ref, clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Resolves the authoritative RBAC role from verified bootstrap email + /admins/{uid} + /staff/{uid}.
 * Mirrors firestore.rules exactly so UI permissions never drift from server-enforced rules.
 */
export async function resolveUserIdentity(user: User): Promise<ResolvedAuthIdentity> {
  let profile: UserProfile | null = null;
  try {
    profile = await ensureUserProfileDocument(user);
  } catch {
    profile = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || 'WALLDECOR99 Member',
      role: 'customer',
    };
  }

  // Bootstrap Super Admin check (requires verified email)
  if (
    user.emailVerified &&
    user.email &&
    user.email.toLowerCase() === FIREBASE_META.bootstrapSuperAdminEmail.toLowerCase()
  ) {
    return {
      role: 'super_admin',
      assignedCategories: [],
      profile: { ...profile, role: 'super_admin' },
    };
  }

  if (user.emailVerified) {
    // Check trusted /admins/{uid}
    try {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      if (adminSnap.exists()) {
        return {
          role: 'super_admin',
          assignedCategories: [],
          profile: { ...profile, role: 'super_admin' },
        };
      }
    } catch {
      // Not an admin or permission denied
    }

    // Check trusted /staff/{uid}
    try {
      const staffSnap = await getDoc(doc(db, 'staff', user.uid));
      if (staffSnap.exists()) {
        const data = staffSnap.data() as Record<string, unknown>;
        if (data.active === true) {
          const cats = Array.isArray(data.assignedCategories)
            ? data.assignedCategories.map(String)
            : [];
          return {
            role: 'staff',
            assignedCategories: cats,
            profile: { ...profile, role: 'staff' },
          };
        }
      }
    } catch {
      // Not staff
    }
  }

  return {
    role: 'customer',
    assignedCategories: [],
    profile: { ...profile, role: 'customer' },
  };
}
