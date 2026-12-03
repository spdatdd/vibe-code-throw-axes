import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID_DIR = path.join(ROOT, 'android');
const VARIABLES_GRADLE = path.join(ANDROID_DIR, 'variables.gradle');
const APP_BUILD_GRADLE = path.join(ANDROID_DIR, 'app', 'build.gradle');

const versionCode = parseInt(process.env.VERSION_CODE || '2', 10);
const versionName = process.env.VERSION_NAME || '1.0.0';
const minSdk = parseInt(process.env.MIN_SDK || '24', 10);
const targetSdk = parseInt(process.env.TARGET_SDK || '36', 10);

if (!fs.existsSync(APP_BUILD_GRADLE)) {
  console.error('Missing android/app/build.gradle. Run "npx cap add android" first.');
  process.exit(1);
}

// 1. Update minSdkVersion (>=24 for Play Integrity), compileSdkVersion & targetSdkVersion (API 36+)
if (fs.existsSync(VARIABLES_GRADLE)) {
  let vars = fs.readFileSync(VARIABLES_GRADLE, 'utf8');
  vars = vars.replace(/minSdkVersion\s*=\s*\d+/, `minSdkVersion = ${minSdk}`);
  vars = vars.replace(/compileSdkVersion\s*=\s*\d+/, `compileSdkVersion = ${targetSdk}`);
  vars = vars.replace(/targetSdkVersion\s*=\s*\d+/, `targetSdkVersion = ${targetSdk}`);
  fs.writeFileSync(VARIABLES_GRADLE, vars, 'utf8');
  console.log(`Updated variables.gradle: minSdkVersion = ${minSdk}, compileSdkVersion & targetSdkVersion = ${targetSdk}`);
}

// Ensure AGP allows compileSdk 36 without warning/error
const GRADLE_PROPS = path.join(ANDROID_DIR, 'gradle.properties');
if (fs.existsSync(GRADLE_PROPS)) {
  let props = fs.readFileSync(GRADLE_PROPS, 'utf8');
  if (!props.includes('android.suppressUnsupportedCompileSdk')) {
    props += `\nandroid.suppressUnsupportedCompileSdk=${targetSdk}\n`;
    fs.writeFileSync(GRADLE_PROPS, props, 'utf8');
  }
}

// 2. Configure versionCode, versionName, and release signingConfigs in android/app/build.gradle
let gradle = fs.readFileSync(APP_BUILD_GRADLE, 'utf8');

gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);

if (!gradle.includes('keystorePropertiesFile')) {
  const header = `def keystorePropertiesFile = rootProject.file("keystore.properties")
def keystoreProperties = new Properties()
if (keystorePropertiesFile.exists()) {
    keystoreProperties.load(new FileInputStream(keystorePropertiesFile))
}

`;
  gradle = header + gradle;
}

if (!gradle.includes('signingConfigs {')) {
  const signingBlock = `    signingConfigs {
        release {
            if (keystorePropertiesFile.exists()) {
                storeFile file(keystoreProperties['storeFile'])
                storePassword keystoreProperties['storePassword']
                keyAlias keystoreProperties['keyAlias']
                keyPassword keystoreProperties['keyPassword']
            }
        }
    }
    buildTypes {`;
  if (!gradle.includes('    buildTypes {')) {
    console.error('Could not locate buildTypes block in android/app/build.gradle');
    process.exit(1);
  }
  gradle = gradle.replace('    buildTypes {', signingBlock);
}

if (!gradle.includes('signingConfig signingConfigs.release')) {
  const buildTypesReleaseRe = /(buildTypes\s*\{\s*[\r\n]+\s*release\s*\{)/;
  if (!buildTypesReleaseRe.test(gradle)) {
    console.error('Could not locate buildTypes { release { ... } } in android/app/build.gradle');
    process.exit(1);
  }
  gradle = gradle.replace(
    buildTypesReleaseRe,
    `$1\n            signingConfig signingConfigs.release`
  );
}

fs.writeFileSync(APP_BUILD_GRADLE, gradle, 'utf8');
console.log(`Configured release signing in android/app/build.gradle (versionCode=${versionCode}, versionName=${versionName})`);
