import { describe, expect, it } from 'vitest';
import { decryptApiKey, encryptApiKey, maskApiKey } from '../services/vault.js';
import { validateUploadedFile } from '../services/parser.js';

describe('BYOK AES-256-GCM Vault and Magic-Byte Validation', () => {
  it('encrypts and decrypts API keys cleanly and detects tampering', () => {
    const rawKey = 'AIzaSyD-ExampleSecretKey99887766';
    const secret = 'test-secret-key-with-sufficient-entropy-1234567890';
    const encrypted = encryptApiKey(rawKey, secret);

    expect(encrypted.encryptedKey).not.toContain('AIza');
    expect(encrypted.keyHint).toBe('AIza••••7766');
    expect(decryptApiKey(encrypted, secret)).toBe(rawKey);

    expect(() =>
      decryptApiKey(
        { ...encrypted, authTag: Buffer.alloc(16, 0).toString('base64') },
        secret
      )
    ).toThrow();
  });

  it('masks short keys safely', () => {
    expect(maskApiKey('short')).toBe('••••');
  });

  it('rejects non-PDF bytes disguised with a .pdf extension', async () => {
    const fakePdf = Buffer.from('<script>alert("xss")</script>', 'utf8');
    await expect(validateUploadedFile(fakePdf, 'malicious.pdf')).rejects.toThrow(
      /signature mismatch/i
    );
  });

  it('accepts valid plain markdown files', async () => {
    const md = Buffer.from('# Policy\n\nAll employees receive 20 days PTO.', 'utf8');
    const result = await validateUploadedFile(md, 'policy.md');
    expect(result).toEqual({ ext: '.md', mimeType: 'text/markdown' });
  });
});
