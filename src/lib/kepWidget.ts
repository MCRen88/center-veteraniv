// Typed access to the IIT sign widget (an iframe from eu.iit.com.ua).
// The connector script public/iit/eusign-20240701.js is the vendor file from the ІСЕІ widget
// sample (EUSignWidget(Usage)-20220527.zip, connector version 20240701); it defines window.EndUser.
// The widget reads the applicant's key (file, token or cloud KEP of any КНЕДП) inside the iframe:
// the key and its password never reach the portal.

const CONNECTOR_URL = '/iit/eusign-20240701.js';

// The iframe accepts only registered site origins (localhost works for development).
export const KEP_WIDGET_URL: string =
  import.meta.env.VITE_KEP_WIDGET_URL || 'https://eu.iit.com.ua/sign-widget/v20240301/';

export interface KepCertificateInfo {
  subjCN?: string;
  subjFullName?: string;
  subjDRFOCode?: string;
  issuerCN?: string;
  serial?: string;
  publicKeyType?: number;
  keyUsageType?: number;
  certEndTime?: string | Date;
}

export interface KepKeyCertificate {
  data?: Uint8Array;
  infoEx: KepCertificateInfo;
}

/** Cloud keys ask the applicant to confirm an operation by scanning a QR code in the provider's app. */
export interface KepConfirmRequest {
  url: string;
  qrImage: string; // BMP image, base64
  mobileAppName: string;
}

interface EndUserInstance {
  ReadPrivateKey(): Promise<KepKeyCertificate[]>;
  AddEventListener(eventType: number, listener: (event: Record<string, string>) => void): Promise<void>;
  ResetPrivateKey(): Promise<void>;
  SignData(
    data: Uint8Array | string,
    external?: boolean,
    asBase64String?: boolean,
    signAlgo?: number,
    previousSign?: null,
    signType?: number
  ): Promise<string>;
  destroy(): void;
}

interface EndUserConstructor {
  new (parentId: string, id: string, src: string, formType: number, formParams?: unknown): EndUserInstance;
  FormType: { ReadPKey: number };
  FormParams: new () => { ownCAOnly: boolean; showPKInfo: boolean; showSignTip: boolean; language: string };
  SignAlgo: { DSTU4145WithGOST34311: number; RSAWithSHA: number; ECDSAWithSHA: number };
  SignType: { CAdES_X_Long: number };
  PublicKeyType: { DSTU4145: number; RSA: number; ECDSA: number };
  KeyUsage: { DigitalSignature: number };
  EventType: { ConfirmKSPOperation: number };
}

declare global {
  interface Window {
    EndUser?: EndUserConstructor;
  }
}

let connectorPromise: Promise<EndUserConstructor> | null = null;

function loadConnector(): Promise<EndUserConstructor> {
  if (window.EndUser) return Promise.resolve(window.EndUser);
  if (!connectorPromise) {
    connectorPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = CONNECTOR_URL;
      script.async = true;
      script.onload = () => (window.EndUser ? resolve(window.EndUser) : reject(new Error('EndUser is not defined')));
      script.onerror = () => {
        connectorPromise = null;
        reject(new Error('Не вдалося завантажити модуль підпису.'));
      };
      document.head.appendChild(script);
    });
  }
  return connectorPromise;
}

export interface KepWidget {
  /** Resolves when the applicant has read their key in the widget. */
  readKey(): Promise<KepKeyCertificate[]>;
  /** Detached CAdES-X Long signature (base64) over the UTF-8 bytes of `text`. */
  sign(text: string, certificates: KepKeyCertificate[]): Promise<string>;
  reset(): Promise<void>;
  destroy(): void;
}

/**
 * Creates the widget iframe inside the element with id `parentId`.
 * `onConfirm` receives QR confirmation requests of cloud keys (null when the operation ends).
 */
export async function createKepWidget(
  parentId: string,
  onConfirm: (request: KepConfirmRequest | null) => void
): Promise<KepWidget> {
  const EndUser = await loadConnector();
  const params = new EndUser.FormParams();
  params.showSignTip = false;
  params.language = 'ua';
  const widget = new EndUser(parentId, `${parentId}-iframe`, KEP_WIDGET_URL, EndUser.FormType.ReadPKey, params);

  // The signing algorithm must match the public key type of the signing certificate.
  const signAlgo = (certificates: KepKeyCertificate[]) => {
    const signing = certificates.find((c) => (Number(c.infoEx?.keyUsageType) & EndUser.KeyUsage.DigitalSignature) !== 0)
      ?? certificates[0];
    switch (Number(signing?.infoEx?.publicKeyType)) {
      case EndUser.PublicKeyType.RSA: return EndUser.SignAlgo.RSAWithSHA;
      case EndUser.PublicKeyType.ECDSA: return EndUser.SignAlgo.ECDSAWithSHA;
      default: return EndUser.SignAlgo.DSTU4145WithGOST34311;
    }
  };

  return {
    readKey: async () => {
      const certificates = await widget.ReadPrivateKey();
      // As in the vendor sample: the listener is registered after the key is read.
      await widget.AddEventListener(EndUser.EventType.ConfirmKSPOperation, (event) => {
        onConfirm({
          url: event.url || '',
          // The connector documents `qrImage`; the vendor sample page reads `qrCode`.
          qrImage: event.qrImage || event.qrCode || '',
          mobileAppName: event.mobileAppName || ''
        });
      });
      return certificates;
    },
    sign: async (text, certificates) => {
      try {
        return await widget.SignData(
          new TextEncoder().encode(text), true, true, signAlgo(certificates), null, EndUser.SignType.CAdES_X_Long
        );
      } finally {
        onConfirm(null);
      }
    },
    reset: () => widget.ResetPrivateKey(),
    destroy: () => {
      try {
        // Removes the message listener, then the iframe from its parent.
        widget.destroy();
      } catch {
        // React may have removed or replaced the parent element already.
      }
    }
  };
}

/** The signing certificate's owner as shown by the widget (for display only; the server re-checks). */
export function keyOwner(certificates: KepKeyCertificate[]) {
  const info = (certificates.find((c) => c.infoEx?.subjFullName || c.infoEx?.subjCN) ?? certificates[0])?.infoEx ?? {};
  return {
    name: info.subjFullName || info.subjCN || '',
    drfo: info.subjDRFOCode || '',
    issuer: info.issuerCN || ''
  };
}
