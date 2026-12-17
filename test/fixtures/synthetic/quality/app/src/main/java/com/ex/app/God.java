package com.ex.app;

import com.ex.core.Dep1;
import com.ex.core.Dep2;
import com.ex.core.Dep3;
import com.ex.core.Dep4;
import com.ex.core.Dep5;
import com.ex.core.Dep6;
import com.ex.core.Dep7;
import com.ex.core.Dep8;
import com.ex.core.Dep9;
import com.ex.core.Dep10;
import com.ex.core.Dep11;
import com.ex.core.Dep12;
import com.ex.core.Dep13;
import com.ex.core.Dep14;
import com.ex.core.Dep15;
import com.ex.core.Dep16;

/** Deliberately bad: uses 16 classes, each method touches only its own field. */
public class God {
    private Dep1 d1 = new Dep1();
    private Dep2 d2 = new Dep2();
    private Dep3 d3 = new Dep3();
    private Dep4 d4 = new Dep4();
    private Dep5 d5 = new Dep5();
    private Dep6 d6 = new Dep6();
    private Dep7 d7 = new Dep7();
    private Dep8 d8 = new Dep8();
    private Dep9 d9 = new Dep9();
    private Dep10 d10 = new Dep10();
    private Dep11 d11 = new Dep11();
    private Dep12 d12 = new Dep12();
    private Dep13 d13 = new Dep13();
    private Dep14 d14 = new Dep14();
    private Dep15 d15 = new Dep15();
    private Dep16 d16 = new Dep16();

    int m1(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d1.go();
        }
        return s;
    }

    int m2(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d2.go();
        }
        return s;
    }

    int m3(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d3.go();
        }
        return s;
    }

    int m4(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d4.go();
        }
        return s;
    }

    int m5(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d5.go();
        }
        return s;
    }

    int m6(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d6.go();
        }
        return s;
    }

    int m7(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d7.go();
        }
        return s;
    }

    int m8(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d8.go();
        }
        return s;
    }

    int m9(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d9.go();
        }
        return s;
    }

    int m10(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d10.go();
        }
        return s;
    }

    int m11(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d11.go();
        }
        return s;
    }

    int m12(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d12.go();
        }
        return s;
    }

    int m13(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d13.go();
        }
        return s;
    }

    int m14(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d14.go();
        }
        return s;
    }

    int m15(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d15.go();
        }
        return s;
    }

    int m16(int a) {
        int s = 0;
        for (int i = 0; i < a; i++) {
            if (i % 2 == 0) s += d16.go();
        }
        return s;
    }
}
