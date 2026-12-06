// Files a previous session may have left in USER_DATA_PATH (the quota is 200 MB):
// voice clips are deleted on page unload, but not if the app was killed; decoded
// sprite sheets came from older builds that inlined the images as base64.
const STALE_FILES = /^(corgi-voice-.+\.mp3|corgi-sheet-\d+\.webp)$/;

function cleanStaleFiles() {
  const fs = wx.getFileSystemManager();
  const root = wx.env.USER_DATA_PATH;
  fs.readdir({
    dirPath: root,
    success: ({ files }) => {
      for (const name of files || []) {
        if (STALE_FILES.test(name)) fs.unlink({ filePath: root + "/" + name, fail() {} });
      }
    },
    fail() {}
  });
}

App({
  onLaunch() {
    cleanStaleFiles();
  }
});
