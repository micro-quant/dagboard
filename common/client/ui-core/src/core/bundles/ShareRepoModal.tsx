// Share via git, in one modal, which the Share dialog and the brick's Share open: the user
// publishes the workspace as a git repo on GitHub or GitLab. The modal takes the repo's URL, which
// the user's settings keep, and so the workspace's .dagboard/, and which the README's "Open in
// dagboard.ai" link names. The app commits the workspace's files and pushes them to the repo's
// default branch itself, in any browser, with the user's token for the host, which the window
// keeps as it keeps the AI key. A branch that moved since the last push shows the commits
// since, and the app pushes on top of them only once the user says so. Or the user commits and
// pushes with the git they already use: where the browser can keep a folder, as Chromium on
// desktop can, the workspace is kept in one in the repo layout, as "Kept in" chooses it, with the
// git commands to run there, and elsewhere the modal says that it needs such a browser, since a
// repo isn't shared as a zip. Where the app offers cloud drives, in any browser, the cloud
// option keeps the workspace in a folder in one, as Data does, and says how to share that
// folder with the drive's own sharing. Once the URL names a repo, each dagboard has its
// link, which opens it in the app from the repo's default branch. Each dagboard has
// "Commit its latest results". The modal reports inline. It looks as the Share dialog does, as
// numbered steps, each with a line of guidance at most and its longer explanation behind Learn
// more: the repo's URL, then the ways to publish as cards, push from the app, your own git or a
// cloud drive, with the chosen one's details under them, the one the workspace is kept for chosen
// first, then each dagboard's link, and last the results to commit, which is optional.
//
// Its ways to publish, their state and its steps' views are in `git-share/`, beside it.
import { Modal, Stack, Text } from "@mantine/core";
import { t } from "@microquant/model/core/i18n/locale";

import { useBackend } from "../backend/BackendProvider.tsx";
import useOverlayStore from "../hooks/useOverlayStore.ts";
import { KeptInDrive } from "../workspace-storage/StorageRows.tsx";
import { CommittedResults } from "./git-share/CommittedResults.tsx";
import { DagboardLinks } from "./git-share/DagboardLinks.tsx";
import { OwnGitStep } from "./git-share/OwnGitStep.tsx";
import { PushStep } from "./git-share/PushStep.tsx";
import { RemoteField } from "./git-share/RemoteField.tsx";
import { Step, StepTitle } from "./git-share/Step.tsx";
import { useShareWay } from "./git-share/useShareWay.ts";
import { ShareTitle, WayCards } from "./ShareParts.tsx";
import { repoOf } from "./share-repo.ts";

export function ShareRepoModal() {
  const { bundles } = useBackend();
  const opened = useOverlayStore(
    (state) => state.activeOverlay?.type === "shareRepo",
  );
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);

  if (!bundles) return null;

  return (
    <Modal
      opened={opened}
      onClose={() => setActiveOverlay(null)}
      title={<ShareTitle icon="tabler:brand-git" title={t("Share via git")} />}
      size="lg"
      radius="lg"
      padding={24}
    >
      <ShareSteps />
    </Modal>
  );
}

function ShareSteps() {
  const { remote, folder, keepsFolder, keepsInDrive, ways, way, choose } =
    useShareWay();

  return (
    <Stack gap="xl">
      <Text size="sm" c="dimmed">
        {t(
          "Publish your dagboards and Logic Bricks as a repo on GitHub or GitLab.",
        )}
      </Text>
      {/* Starts again from the URL saved, once it changes */}
      <RemoteField
        key={remote}
        remote={remote}
        label={<StepTitle number={1}>{t("Repo URL")}</StepTitle>}
      />
      <Step number={2} title={t("How to publish")}>
        <WayCards
          label={t("How to publish")}
          ways={ways}
          value={way}
          onChange={choose}
        >
          {/* Push from the app stays mounted, hidden while another way shows, so the token and
            the commit message typed there aren't asked for again on coming back to it */}
          {ways.some(({ value }) => value === "push") && (
            <div hidden={way !== "push"}>
              <PushStep repo={repoOf(remote)} />
            </div>
          )}
          {way === "drive" ? (
            <KeptInDrive />
          ) : way === "git" ? (
            <OwnGitStep
              remote={remote}
              folder={folder}
              keepsFolder={keepsFolder}
              keepsInDrive={keepsInDrive}
            />
          ) : null}
        </WayCards>
      </Step>
      <Step number={3} title={t("Each dagboard's link")}>
        <DagboardLinks repo={repoOf(remote)} />
      </Step>
      <Step title={t("Results")}>
        <CommittedResults />
      </Step>
    </Stack>
  );
}
