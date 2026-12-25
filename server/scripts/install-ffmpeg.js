/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const config = require("../src/config");
const { ensureMediaTools } = require("../src/services/mediaTools");

ensureMediaTools(config, { autoDownload: true })
  .then((result) => {
    if (!result.available) throw new Error("FFmpeg and FFprobe could not be made available.");
    console.log(result.downloaded ? "FFmpeg setup completed." : "Existing FFmpeg tools are ready.");
  })
  .catch((error) => {
    console.error("FFmpeg setup failed:", error.message);
    process.exitCode = 1;
  });
