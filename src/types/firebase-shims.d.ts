declare module "firebase/app" {
  export function initializeApp(config: Record<string, string>): unknown;
  export function getApps(): unknown[];
  export function getApp(): unknown;
}

declare module "firebase/auth" {
  export function getAuth(app?: unknown): unknown;
  export function signInWithEmailAndPassword(
    auth: unknown,
    email: string,
    password: string,
  ): Promise<{
    user: {
      getIdToken: () => Promise<string>;
    };
  }>;
}
