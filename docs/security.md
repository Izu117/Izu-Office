# Security

Run fixed synthetic workloads only. The mock controller provisions opaque
grants in its own Python process. The broker binds each enrolled principal,
role, room, session label and optional task scope, then checks the operation
and the contract's assignment. The planner, Sol and auditor use separate
principals. A room dispatcher may claim eligible tasks assigned to its Sol
session in that room. A known task ID, displayed session label or lease token
carries no authority on its own.

The SQLite database, grant enrollment, process launcher and gate belong to
trusted bootstrap code. There is no worker transport into them. Fixed mock
workers receive no database handle, signing material, arbitrary command or
repository path. Python object identity and module privacy provide no defense
against arbitrary Python or another process running as the controller's OS
identity. Production identity isolation and its provisioning are incomplete.
Real-provider execution and promotion are blocked. A technical audit grants
no merge or deployment authority.

## Windows execution

The verified boundary is process lifetime for fixed mock commands. A
non-inheritable Windows Job Object limits the fixture tree to three processes.
A child waits for a release byte until it is assigned to the job and the
broker has recorded the PID and checked the lease. Closing the owning job
handle kills its members. Normal cleanup terminates the job, queries for zero
active processes and waits for the root process. The worker and verifier use
an absolute interpreter path, isolated interpreter flags, closed unrelated
handles and an environment allowlist of `SystemRoot`. On other platforms the
fixed runner only confirms root-process cleanup. [Microsoft Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)

A Windows Job Object does not enforce filesystem access or network egress.
The mock uses the controller's Windows identity and launches no untrusted
code. Provider adapters, arbitrary repository tests, and interpretation of
worker output, repository text or screenshots as control instructions are
outside the mock entry point.

| Option | Observed on this host | Implication |
| --- | --- | --- |
| Restricted Windows identity | `runas.exe`, `icacls.exe` and the `CreateRestrictedToken` export were present. No dedicated identity, ACL setup or egress policy was verified. | A separate account or restricted token needs audited ACLs and independent network policy. |
| Windows Sandbox | Windows Pro build 26200. The executable was absent from the checked PATH and System32 location. The read-only DISM feature query required administrator elevation. | Installed and launchable state is unverified. |
| AppContainer | Profile management exports were present in `userenv.dll`. The experimental `Experimental_CreateProcessInSandbox` export was present in `processmodel.dll`. | Export presence proves availability of an entry point. No profile, bound filesystem policy or isolated execution was tested. |

[Windows Sandbox setup](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-install) · [AppContainer isolation](https://learn.microsoft.com/en-us/windows/win32/secauthz/appcontainer-isolation) · [Experimental process sandbox API](https://learn.microsoft.com/en-us/windows/win32/secauthz/createprocessinsandbox)

The real boundary design calls for a separate broker identity and per-attempt
AppContainer or VM. Its filesystem allowlist contains a read-only trusted
runtime and copied input bundle plus one private scratch location. Stage
regular files under a controller-owned root and reject reparse points,
junctions, symlinks, hard links, device paths and alternate streams. Resolve
and verify paths by handle before copying. Keep the broker database,
credentials, protected repositories and other rooms outside the allowlist.
Deny worker egress and loopback. Place any future provider network access in
the trusted adapter, scoped to the approved endpoint and separate from the
worker. Minimize environment and inherited handles and retain the job's
process limits.

Before real use, demonstrate allowed reads and writes and denied reads and
writes using synthetic protected roots, two separate room roots, junction and
symlink attempts, a fake secret, and controlled network listeners. Demonstrate
that a worker cannot open broker storage or invoke privileged broker methods.
The current host has **PARTIAL** OS boundary evidence for mock process
containment and environment filtering. The real-provider execution gate is
**INCOMPLETE**.
