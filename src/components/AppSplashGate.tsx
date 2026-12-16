import React from 'react';
import { useStartupSplashGate } from '../hooks/useStartupSplashGate';
import { isMainAppSurface } from '../utils/appSurface';

// src/components/AppSplashGate.tsx
// 包在根组件树外层：启动门决定何时隐藏首屏加载遮罩（A1 + 统一走门，见 docs/plans/startup-splash-ready.md）。
// 远程控制窗口走 direct（挂载即隐藏），主窗等落地页就绪且 F 动画播完。

const AppSplashGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    useStartupSplashGate({ direct: !isMainAppSurface });

    return <>{children}</>;
};

export default AppSplashGate;
