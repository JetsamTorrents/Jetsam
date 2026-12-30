# Jetsam

## Quick Deploy

**NOTE: To self-host, more setup is required. Check the docs to properly set up!!!!**

## Links And Resources

| Service       | Link         | Source Code |
| ------------- | ------------ | ----------- |
| Jetsam Instance | [jetsam.of.to](https://jetsam.of.to) | [JetsamTorrents/Jetsam](https://github.com/JetsamTorrents/Jetsam) |
| Documentation | [jetsam.of.to/docs](https://jetsam.of.to/docs) | [JetsamTorrents/Jetsam](https://github.com/JetsamTorrents/Jetsam) |

***I provide these if you are not able to host yourself, though I do encourage hosting the frontend.***

## Running Locally

Type the following commands into your terminal / command line to run Jetsam locally

git clone https://github.com/JetsamTorrents/Jetsam.git
cd Jetsam
npm install
npm run dev

Then you can visit the local instance here or, at local host on port 5173.

## Updating a Jetsam Instance

To update a Jetsam instance you can type the below commands into a terminal at the root of your project.

git remote add upstream https://github.com/JetsamTorrents/Jetsam.git
git fetch upstream
git checkout <YOUR_MAIN_BRANCH>
git merge upstream/main
# * Fix any conflicts present during merge *
git add .
git commit -m "Update Jetsam instance (merge upstream/main)"
git push

## Contact / Discord

[Join our Discord](https://discord.gg/jetsam)

## About

Jetsam - Self-hosted media catalog and streaming platform

## License

Jetsam is licensed under the **GNU General Public License, version 3 or later** (GPL-3.0-or-later).

See [LICENSE](LICENSE) for the complete terms.
