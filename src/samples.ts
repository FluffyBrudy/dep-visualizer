export const samples = {
  bun: {
    label: "Bun example",
    format: "bun",
    text: `@acme/core@3.4.0
  ├─ @acme/storage@2.1.0 (requires ^3.4.0)
  │  └─ studio-app@1.0.0 (requires ^2.1.0)
  ├─ @acme/client@5.2.0 (requires ^3.3.0)
  │  └─ studio-app@1.0.0 (requires ^5.2.0)
  └─ @acme/auth@1.8.0 (requires ^3.4.0)
     └─ *deduped

@acme/core@3.2.1
  └─ @acme/legacy-client@4.0.0 (requires ~3.2.0)
     └─ dashboard-app@2.0.0 (requires ^4.0.0)

@acme/core@2.9.0
  └─ @acme/migration-tool@1.3.0 (requires ^2.9.0)
     └─ dashboard-app@2.0.0 (requires ^1.3.0)

@acme/storage@2.0.0
  └─ @acme/legacy-client@4.0.0 (requires ^2.0.0)
     └─ dashboard-app@2.0.0 (requires ^4.0.0)`,
  },
  pnpm: {
    label: "pnpm example",
    format: "pnpm-forward",
    text: `Legend: production dependency, optional only, dev only

studio-app@1.0.0 /projects/studio

dependencies:
@acme/client 5.2.0
├── @acme/core 3.4.0
└── @acme/storage 2.1.0
    └── @acme/core 3.4.0
@acme/legacy-client 4.0.0
└── @acme/core 3.2.1

devDependencies:
@acme/migration-tool 1.3.0
└── @acme/core 2.9.0`,
  },
  json: {
    label: "pnpm JSON",
    format: "pnpm-json",
    text: JSON.stringify(
      [
        {
          name: "@acme/core",
          version: "3.4.0",
          dependents: [
            {
              name: "@acme/client",
              version: "5.2.0",
              requires: "^3.3.0",
              dependents: [
                {
                  name: "studio-app",
                  version: "1.0.0",
                  depField: "dependencies",
                },
              ],
            },
            {
              name: "@acme/storage",
              version: "2.1.0",
              requires: "^3.4.0",
              dependents: [
                {
                  name: "studio-app",
                  version: "1.0.0",
                  depField: "dependencies",
                  deduped: true,
                },
              ],
            },
          ],
        },
        {
          name: "@acme/core",
          version: "3.2.1",
          dependents: [
            {
              name: "@acme/legacy-client",
              version: "4.0.0",
              requires: "~3.2.0",
              dependents: [{ name: "dashboard-app", version: "2.0.0" }],
            },
          ],
        },
      ],
      null,
      2,
    ),
  },
} as const;
