function selectModel(installedModels, configuredModel = "") {
  const preference = configuredModel.trim().toLowerCase();
  if (preference) {
    const configured = installedModels.find((name) =>
      name.toLowerCase() === preference ||
      name.toLowerCase().startsWith(`${preference}:`)
    );
    if (configured) return { model: configured, source: "configured" };
  }

  const detectedGemma = installedModels.find((name) => name.toLowerCase().includes("gemma"));
  return detectedGemma
    ? { model: detectedGemma, source: "auto-detected" }
    : { model: null, source: null };
}

module.exports = { selectModel };
