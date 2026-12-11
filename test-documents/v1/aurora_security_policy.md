# Aurora Information Security & Access Control Policy (Version 1.0)

**Effective Date:** January 10, 2025  
**Policy Owner:** Office of the CISO (security@aurora-cloud.io)  
**Compliance Status:** SOC 2 Type I (audit completed December 2024)

## 1. Authentication & Password Standards
- All employees must rotate corporate passwords every **90 days**.
- Multi-Factor Authentication (MFA) via SMS or TOTP authenticator apps is permitted.
- Hardware security keys (FIDO2/WebAuthn) are optional for engineering staff.

## 2. Cryptographic Key Rotation
- Production database encryption keys and service API secrets must be rotated every **180 days**.
- Bring-Your-Own-Key (BYOK) customer secrets are stored with AES-256-GCM encryption.

## 3. Security Incident Response SLA
- Critical (P0) security breaches must be reported to affected enterprise customers within **24 hours** of confirmation.
- Post-incident root cause analysis (RCA) reports are delivered within **10 business days**.

## 4. Production Access Matrix

| Role | Production DB Access | Approval Required | Session Max TTL |
| --- | --- | --- | --- |
| Software Engineer | Read-only replica | Team Lead | 8 hours |
| Site Reliability Engineer | Break-glass Write | VP Engineering | 4 hours |
| External Contractor | None | N/A | N/A |
