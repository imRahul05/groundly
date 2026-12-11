# Aurora Information Security & Access Control Policy (Version 2.0)

**Effective Date:** September 1, 2026 (Supersedes Version 1.0)  
**Policy Owner:** Office of the CISO (security@aurora-cloud.io)  
**Compliance Status:** SOC 2 Type II Certified & ISO 27001:2022 Certified

## 1. Authentication & Password Standards
- Passwordless **FIDO2/WebAuthn passkeys** are now mandatory for all employees; SMS MFA is strictly prohibited due to SIM-swapping risk.
- Legacy service accounts that cannot use passkeys must rotate passwords every **30 days**.

## 2. Cryptographic Key Rotation
- Production encryption keys and API secrets must be rotated every **90 days** (tightened from 180 days).
- All user-supplied BYOK credentials are encrypted at rest with AES-256-GCM using per-key random 96-bit IVs and strict PostgreSQL Row-Level Security (RLS).

## 3. Security Incident Response SLA
- Critical (P0) security breaches must be reported to affected enterprise customers within **4 hours** of confirmation (tightened from 24 hours).
- Post-incident root cause analysis (RCA) reports are delivered within **3 business days**.

## 4. Production Access Matrix

| Role | Production DB Access | Approval Required | Session Max TTL |
| --- | --- | --- | --- |
| Software Engineer | None (Zero-Standing Access) | Ticket + Peer Review | 1 hour |
| Site Reliability Engineer | Just-in-Time Break-glass | CISO + VP Engineering | 2 hours |
| External Contractor | None | N/A | N/A |
