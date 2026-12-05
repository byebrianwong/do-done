/**
 * The signed-out screen. Deliberately **not** a route.
 *
 * It used to live at `app/(auth)/login.tsx`, reached by a `router.replace`
 * from the root layout once `getSession()` came back empty. That navigation is
 * what broke Android autofill: 1Password and Google's keyboard offered nothing
 * on either field, and the OS reported "Content can't be autofilled".
 *
 * Android builds its autofill view structure per activity, and a native-stack
 * navigation swaps the activity's content without telling `AutofillManager`
 * about it — the documented remedy is `AutofillManager.cancel()`, which
 * neither React Navigation nor react-native-screens calls and which no JS API
 * exposes. So the session stays pinned to the screen we navigated *away* from,
 * and the fields we navigated *to* are invisible to it. The tell is that
 * backgrounding the app and returning fixes it for that launch, because
 * resuming the activity is the other thing that rebuilds the structure. It is
 * open upstream on both sides (react-native-screens#349 / #3130,
 * react-navigation#12210 / #12717) with no fix and no JS-level workaround.
 *
 * Hence: being signed out is a *state* of the app, not a destination inside
 * it. `app/_layout.tsx` renders this in place of the navigator, so the fields
 * are children of the activity's root view from the first frame and nothing
 * navigates to reach them. It also drops the flash of the tab bar that the
 * redirect used to show on a signed-out launch.
 *
 * **Keep it out of `app/`.** A file under there is a route whether or not
 * anything links to it, and a route is arrived at by navigating.
 *
 * "Continue with Google" opens a browser sheet and does not navigate either.
 * See lib/google-sign-in.ts.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  KeyboardAvoidingView,
  Alert,
  Linking,
  StyleSheet,
} from 'react-native';
import { supabase } from '@/lib/supabase';
import { makeStyles, useColors } from '@/lib/use-theme';
import { isAuthCallbackPath } from '@/lib/auth-callback';
import {
  completeAuthCallback,
  isGoogleSignInAvailable,
  signInWithGoogle,
  type GoogleSignInResult,
} from '@/lib/google-sign-in';
import { GoogleLogo } from './GoogleLogo';

// The launch URL stays the same for the life of the process. Read it once, or
// signing out would remount this screen and try to spend the same code again.
let launchUrlChecked = false;

function reportGoogleResult(result: GoogleSignInResult) {
  if (result.status === 'error') {
    Alert.alert('Google sign-in failed', result.message);
  }
}

export function LoginScreen() {
  const styles = useStyles();
  const c = useColors();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleAvailable] = useState(isGoogleSignInAvailable);
  const passwordRef = useRef<TextInput>(null);
  const busy = loading || googleLoading;

  // Android can kill the app while the Google sheet is open. The return URL
  // then starts it again as the launch URL, and the sheet's promise is gone.
  // The PKCE verifier is in AsyncStorage, so the sign-in can still finish here.
  useEffect(() => {
    if (launchUrlChecked) return;
    launchUrlChecked = true;
    let cancelled = false;
    void Linking.getInitialURL().then(async (url) => {
      if (!url || !isAuthCallbackPath(url) || cancelled) return;
      setGoogleLoading(true);
      const result = await completeAuthCallback(url);
      if (cancelled) return;
      setGoogleLoading(false);
      reportGoogleResult(result);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleGoogle() {
    if (busy) return;
    setGoogleLoading(true);
    let result: GoogleSignInResult;
    try {
      result = await signInWithGoogle();
    } catch (e) {
      result = {
        status: 'error',
        message: e instanceof Error ? e.message : 'Could not open the browser.',
      };
    }
    // On success this screen is about to unmount; the state update is harmless.
    setGoogleLoading(false);
    reportGoogleResult(result);
  }

  async function handleSubmit() {
    if (!email.trim() || !password) return;
    setLoading(true);
    const { error } =
      mode === 'signin'
        ? await supabase.auth.signInWithPassword({
            email: email.trim(),
            password,
          })
        : await supabase.auth.signUp({
            email: email.trim(),
            password,
          });
    setLoading(false);

    if (error) {
      Alert.alert('Auth error', error.message);
      return;
    }

    if (mode === 'signup') {
      Alert.alert(
        'Check your email',
        'We sent you a link to confirm your address. Open it to finish signing up.'
      );
    }
  }

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={styles.container}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.card}>
        <Text style={styles.logo}>DoDone</Text>
        <Text style={styles.subtitle}>
          {mode === 'signin' ? 'Welcome back' : 'Create your account'}
        </Text>

        {googleAvailable && (
          <>
            <Pressable
              testID="login-google"
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.googleButton,
                (busy || pressed) && styles.buttonPressed,
              ]}
              onPress={handleGoogle}
              disabled={busy}
            >
              <GoogleLogo />
              <Text style={styles.googleButtonText}>
                {googleLoading ? 'Opening Google…' : 'Continue with Google'}
              </Text>
            </Pressable>

            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>or</Text>
              <View style={styles.dividerLine} />
            </View>
          </>
        )}

        <Text style={[styles.label, googleAvailable && styles.firstLabel]}>
          Email
        </Text>
        <TextInput
          testID="login-email"
          style={styles.input}
          placeholder="you@example.com"
          placeholderTextColor={c.textFaint}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          // Autofill hints: `autoComplete` drives Android's autofillHints,
          // `textContentType` drives iOS AutoFill. Password managers only
          // offer to fill fields they can identify.
          autoComplete="email"
          textContentType="username"
          importantForAutofill="yes"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordRef.current?.focus()}
          value={email}
          onChangeText={setEmail}
        />

        <Text style={styles.label}>Password</Text>
        <TextInput
          ref={passwordRef}
          testID="login-password"
          style={styles.input}
          placeholder="••••••••"
          placeholderTextColor={c.textFaint}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          // Signup asks for a *new* password so managers offer to generate
          // and save one instead of filling the existing credential.
          autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
          textContentType={mode === 'signin' ? 'password' : 'newPassword'}
          importantForAutofill="yes"
          returnKeyType="go"
          onSubmitEditing={handleSubmit}
          value={password}
          onChangeText={setPassword}
        />

        <Pressable
          testID="login-submit"
          style={({ pressed }) => [
            styles.button,
            (busy || pressed) && styles.buttonPressed,
          ]}
          onPress={handleSubmit}
          disabled={busy}
        >
          <Text style={styles.buttonText}>
            {loading ? '...' : mode === 'signin' ? 'Sign in' : 'Sign up'}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => setMode(mode === 'signin' ? 'signup' : 'signin')}
        >
          <Text style={styles.switchText}>
            {mode === 'signin' ? 'New here? Sign up' : 'Have an account? Sign in'}
          </Text>
        </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((c) => ({
  container: {
    flex: 1,
    // The screen behind the card. `background` (gray-100 in light, was
    // gray-50) rather than `surfaceMuted`, so the card stays lighter than its
    // ground in dark.
    backgroundColor: c.background,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 24,
  },
  card: {
    backgroundColor: c.surface,
    borderRadius: 16,
    padding: 24,
    shadowColor: c.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 3,
  },
  logo: {
    fontSize: 32,
    fontWeight: '800',
    color: c.accent,
    textAlign: 'center',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 14,
    color: c.textMuted,
    textAlign: 'center',
    marginBottom: 28,
  },
  googleButton: {
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  googleButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: c.text,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 20,
    marginBottom: 4,
  },
  dividerLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.borderStrong,
  },
  dividerText: {
    fontSize: 12,
    color: c.textMuted,
  },
  firstLabel: {
    marginTop: 8,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    color: c.textSecondary,
    marginBottom: 6,
    marginTop: 12,
  },
  input: {
    height: 44,
    borderWidth: 1,
    borderColor: c.borderStrong,
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 15,
    color: c.text,
    backgroundColor: c.surface,
  },
  button: {
    backgroundColor: c.accentFill,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 20,
  },
  buttonPressed: {
    opacity: 0.8,
  },
  buttonText: {
    color: c.onAccent,
    fontSize: 15,
    fontWeight: '600',
  },
  switchText: {
    textAlign: 'center',
    color: c.accent,
    fontSize: 13,
    marginTop: 16,
  },
}));
