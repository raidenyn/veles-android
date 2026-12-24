import io.github.detekt.metrics.CognitiveComplexity;
import io.github.detekt.parser.KtCompiler;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.ArrayDeque;
import java.util.Deque;
import org.jetbrains.kotlin.com.intellij.psi.PsiElement;
import org.jetbrains.kotlin.com.intellij.psi.PsiErrorElement;
import org.jetbrains.kotlin.psi.*;

/** Prints tab separated FILE, FN, SUPPRESS and ERROR lines: {@code <folder> <file list>}. */
public class KotlinScores {
    private static final PrintStream OUT = new PrintStream(System.out, true, StandardCharsets.UTF_8);

    public static void main(String[] args) throws Exception {
        KtCompiler compiler = new KtCompiler();
        Path root = Path.of(args[0]);
        for (String relative : Files.readAllLines(Path.of(args[1]), StandardCharsets.UTF_8)) {
            KtFile file = compiler.compile(root, root.resolve(relative));
            OUT.println("FILE\t" + relative);
            scan(relative, file);
            score(relative, file);
        }
    }

    private static final Pattern LITERAL = Pattern.compile("\"([^\"]*)\"");

    private static void scan(String relative, KtFile file) {
        file.accept(new KtTreeVisitorVoid() {
            @Override
            public void visitErrorElement(PsiErrorElement element) {
                OUT.println("ERROR\t" + relative + "\t" + line(file, element.getTextOffset()) + "\t"
                        + element.getErrorDescription());
            }

            @Override
            public void visitAnnotationEntry(KtAnnotationEntry entry) {
                if (suppresses(entry)) {
                    OUT.println("SUPPRESS\t" + relative + "\t" + line(file, entry.getTextOffset()) + "\t"
                            + flat(entry.getText()));
                }
                super.visitAnnotationEntry(entry);
            }
        });
    }

    private static boolean suppresses(KtAnnotationEntry entry) {
        String type = String.valueOf(entry.getShortName());
        if (!type.equals("Suppress") && !type.equals("SuppressWarnings")) {
            return false;
        }
        Matcher literal = LITERAL.matcher(entry.getText());
        while (literal.find()) {
            String rule = literal.group(1).replaceFirst("^detekt[:.]", "").replaceFirst("^complexity[:.]", "");
            if (rule.equals("CognitiveComplexMethod") || rule.equals("complexity") || rule.equals("all")) {
                return true;
            }
        }
        return false;
    }

    /** Named functions that are not inside another function; an inner one counts in the outer. */
    private static void score(String relative, KtFile file) {
        file.accept(new KtTreeVisitorVoid() {
            @Override
            public void visitNamedFunction(KtNamedFunction function) {
                if (function.getName() == null) {
                    super.visitNamedFunction(function);
                    return;
                }
                OUT.println("FN\t" + relative + "\t" + flat(name(function)) + "\t"
                        + CognitiveComplexity.Companion.calculate(function) + "\t"
                        + line(file, function.getTextOffset()));
            }
        });
    }

    private static String name(KtNamedFunction function) {
        Deque<String> parts = new ArrayDeque<>();
        parts.addFirst(function.getName());
        for (PsiElement p = function.getParent(); p != null && !(p instanceof KtFile); p = p.getParent()) {
            if (p instanceof KtClassOrObject) {
                parts.addFirst(scope((KtClassOrObject) p));
            }
        }
        return String.join(".", parts);
    }

    private static String scope(KtClassOrObject type) {
        if (type.getName() != null) {
            return type.getName();
        }
        boolean companion = type instanceof KtObjectDeclaration && ((KtObjectDeclaration) type).isCompanion();
        return companion ? "Companion" : "<object>";
    }

    private static int line(KtFile file, int offset) {
        return (int) file.getText().substring(0, offset).chars().filter(c -> c == '\n').count() + 1;
    }

    private static String flat(String text) {
        return text.replaceAll("\\s+", " ");
    }
}
