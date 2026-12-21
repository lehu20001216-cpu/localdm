import "react-native-gesture-handler";
import { registerRootComponent } from "expo";

// 只有 scripts/v2-demo.mjs 会设这两个变量；正式包里整段被剔除
registerRootComponent(
  process.env.EXPO_PUBLIC_V3_DEMO
    ? require("./src/v3/demo/Demo").default
    : process.env.EXPO_PUBLIC_V2_DEMO
      ? require("./src/v2/demo/Demo").default
      : require("./App").default,
);
