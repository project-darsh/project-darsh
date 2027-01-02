# Test copy on Hostinger

Every change merged into `main` is built by GitHub and sent to one Hostinger VPS. The test copy holds made-up data
and three test accounts only. Real accounts wait until sign-in has its second step.

## What you need

- A Hostinger **VPS** plan. Web and Cloud hosting cannot run Darsh.
- The VPS set up with Hostinger's **Docker** template, so that Docker Manager opens in hPanel. Nothing else on it may
  use ports 80 and 443.

## Set it up once

1. **Point the address at the VPS.** Where the DNS of projectdarsh.in is managed, add an **A** record with the name
   `test` and the IP address of the VPS.
2. **Add four secrets** in GitHub, under
   [Settings > Secrets and variables > Actions](https://github.com/project-darsh/project-darsh/settings/secrets/actions):

   | Secret                  | Value                                                                   |
   | ----------------------- | ----------------------------------------------------------------------- |
   | `HOSTINGER_API_KEY`     | A token from hPanel, under Dev tools > API > API tokens                 |
   | `DARSH_SECRET_KEY`      | 64 random letters and digits                                            |
   | `DARSH_DB_PASSWORD`     | 32 random letters and digits. Do not change it after the first start    |
   | `DARSH_SAMPLE_PASSWORD` | The password for the three test accounts: 16 or more letters and digits |

3. **Add one variable** on the
   [Variables tab](https://github.com/project-darsh/project-darsh/settings/variables/actions): `HOSTINGER_VM_ID`. It is
   the number in the server's name, so `srv123456.hstgr.cloud` gives `123456`. Deploying is off until this is set.
4. **Start it:** open [Deploy test copy](https://github.com/project-darsh/project-darsh/actions/workflows/deploy.yml)
   and choose **Run workflow**.
5. **Make the package public.** The first run stops here, because GitHub keeps new packages private. Open the
   [package settings](https://github.com/users/project-darsh/packages/container/darsh/settings), change the visibility
   to public, and run the workflow again.

Darsh then opens at https://test.projectdarsh.in. Sign in as `editor@example.org`, `approver@example.org` or
`admin@example.org` with the sample password.

To use another address, add a variable `DARSH_ADDRESS`.

## Good to know

- The Hostinger token can manage the whole Hostinger account, including domains and billing. Keep it only in the GitHub
  secret, give it an end date, and delete it in hPanel if it ever leaks. Deploying stops when it ends.
- If the repository becomes private again, Hostinger needs a deploy key to read it, and the package needs a login.
- There are no backups, because the test copy holds nothing that matters. The live copy will need them.
