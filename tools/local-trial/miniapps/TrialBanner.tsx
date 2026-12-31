import React from "react";
import { Text, View } from "@tarojs/components";
import { currentLabel, switchIdentity } from "./api";

export default function TrialBanner() {
  return (
    <View className="trial-switch" onClick={switchIdentity}>
      <Text className="trial-switch__label">本地验收 · {currentLabel()}</Text>
      <Text className="trial-switch__action">切换身份 ›</Text>
    </View>
  );
}
