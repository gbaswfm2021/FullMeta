# 求解器与维护

- js/geometry.js 解析逐层材料和轮廓。js/fourier.js 在顶点和边交点处分区，将覆盖后的区域拆为梯形，解析积分得到双傅里叶系数。卷积矩阵需要 ±2M、±2N 的系数。
- js/solver.js 采用 exp(−i(kx x + ky y)) 展开，横向波数为入射分量加倒格矢。令 D 为 ρ₀/ρ 的卷积矩阵，C 为 (ρ₀/ρ)(c₀/c)² 的卷积矩阵，X、Y 为除以 k₀ 的横向波数对角阵。沿 k₀z 的一阶系统使用状态 [p, ρ₀c₀v_z]，两个非对角块为 −i D⁻¹ 和 −i(C − XDX − YDY)。
- js/slab.js 对短层矩阵级数求值后以散射矩阵倍增。求解器从出口递推负载，再正向回代。指定 z 平面落在层内时分段传播，保留平面上的总声压。pressure(sample,x,y) 使用全部谐波重建复声压。改变 study.plane 后重新计算。
- js/worker.js 运行扫频。package.js 负责取消旧任务和更新画布及表格。修改 ui/results.jsx 后在应用目录执行 node build-frontend.mjs。
- node solver.test.mjs 检查模型创建、示例、均匀场、板透射、几何积分和 FEM 结果。node smoke.mjs 需要已构建的 FullMeta kernel、Chrome 和 Playwright，可用 PLAYWRIGHT_PATH 指定模块位置。它在临时工作区运行。

[使用说明](../docs/README.md) · [FEM 验证](../validation/README.md)
