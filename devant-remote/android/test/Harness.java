package ph.devantremote;

import java.io.File;
import java.nio.file.Files;
import java.util.Scanner;
import org.json.JSONObject;

/** Lets test_android.py drive TvLink: one "action json" per line in, one answer per line out. */
final class Harness {
    public static void main(String[] args) throws Exception {
        TvLink tv = new TvLink(new File(args[0]), "127.0.0.1", Integer.parseInt(args[1]));
        Scanner in = new Scanner(System.in, "UTF-8");
        while (in.hasNextLine()) {
            String[] line = in.nextLine().split(" ", 2);
            JSONObject body = new JSONObject(line[1]);
            try {
                if (line[0].equals("cert")) {
                    tv.useCertificate(Files.readAllBytes(new File(body.getString("file")).toPath()), body.getString("password"));
                    System.out.println(tv.status());
                } else {
                    System.out.println(tv.handle(line[0], body));
                }
            } catch (java.io.IOException e) {
                System.out.println(TvLink.object("failed", e.getMessage()));
            }
        }
    }
}
